import base64
import gzip
import json
import uuid
from pathlib import Path

import numpy as np
import pandas as pd
from jinja2 import Environment, FileSystemLoader

# gzip level for the notebook payload: 6 is about as small as 9 at less than half the time
COMPRESS_LEVEL = 6

# major version of the data-viewer JS this accessor works with; the template loads its newest release
JS_VERSION = "1"
# load the JS from here instead, e.g. the GitHub Pages build of main while working on the JS
VIEWER_URL = None


def clean_value(value):
    """Make a cell JSON-ready: missing values (also inside lists and dicts) become None, numpy
    arrays and sets become lists, numpy scalars Python scalars. JSON has no NaN, and json.dumps
    writes float NaN without calling the serializer, so nested NaN must go before it.
    """
    # fast path for the common scalars (float covers np.float64, int covers bool)
    if isinstance(value, float):
        return None if value != value else value
    if isinstance(value, (str, int)):
        return value
    if isinstance(value, np.ndarray):
        value = value.tolist()
    if isinstance(value, (list, tuple, set, frozenset)):
        return [clean_value(item) for item in value]
    if isinstance(value, dict):
        return {str(key): clean_value(item) for key, item in value.items()}
    if isinstance(value, np.generic):
        value = value.item()
    return None if pd.api.types.is_scalar(value) and pd.isna(value) else value


class ViewAccessor:
    """Pandas accessor for rendering DataFrames and Series in the data-viewer component.

    Registered as `df.viewer` / `s.viewer`. Converts pandas objects to the JSON
    format expected by <data-viewer> and provides Jupyter rendering via _repr_html_.

    Format options can be set via `df.viewer.format_options` to control number/date
    formatting per column. Keys are column names (or tuple prefixes for MultiIndex
    columns), values are dicts passed through to the viewer's formatter.

    Usage:
        df.viewer                          # renders in Jupyter
        df.viewer.get_json()               # JSON string for <data-viewer src="...">
        df.viewer.data_spec                # raw dict before serialization
        df.viewer.format_options = {...}   # set per-column formatting
    """
    def __init__(self, pandas_obj):
        self._obj = pandas_obj
        template_dir = Path(__file__).parent / "templates"
        self._jinja_env = Environment(loader=FileSystemLoader(template_dir))

    @property
    def data_spec(self):
        """Return the data dict that would be consumed by the viewer.

        Returns a dict with keys: 'values', 'columns', 'index'.
        Both 'columns' and 'index' are dicts containing
        'values', 'names', 'dtypes', and 'formatOptions'.
        """
        return self._prepare_data()

    @property
    def format_options(self):
        """Per-column format options stored in df.attrs.

        Keys are column names (str) or tuple prefixes for MultiIndex columns.
        Values are dicts passed to the viewer's formatter, e.g.
        {"decimals": 2, "prefix": "€"}.

        Prefix matching: for a MultiIndex column ('A', 'B', 'C'),
        the accessor checks ('A', 'B', 'C'), then ('A', 'B'), then 'A'.
        """
        return self._obj.attrs.get("flatbread_viewer_format_options", {})

    @format_options.setter
    def format_options(self, value):
        self._obj.attrs["flatbread_viewer_format_options"] = value

    def get_json(self):
        """Serialize the data spec to a JSON string.

        Handles NaN (-> null, also inside lists and dicts), datetime (-> ISO 8601),
        and falls back to str() for other non-serializable types.
        """
        data = self._prepare_data()
        return json.dumps(data, default=self.json_serializer)

    def get_payload(self):
        """Serialize the data spec to base64-encoded gzipped JSON.

        The notebook template embeds this instead of the JSON itself: about half
        the size in the cell output. Decoded in the browser with DecompressionStream.
        """
        compressed = gzip.compress(self.get_json().encode(), compresslevel=COMPRESS_LEVEL)
        return base64.b64encode(compressed).decode("ascii")

    def _prepare_data(self) -> dict:
        """Convert pandas object to data-viewer format"""
        df = self._obj.to_frame() if isinstance(self._obj, pd.Series) else self._obj

        return {
            "values": [
                [clean_value(cell) for cell in row]
                for row in df.values.tolist()
            ],
            "columns": {
                "values": list(df.columns),
                "names": list(df.columns.names),
                "dtypes": self._get_column_dtypes(df),
                "formatOptions": [self._resolve_format_option(col) for col in df.columns],
            },
            "index": {
                "values": list(df.index),
                "names": list(df.index.names),
                "dtypes": self._get_index_dtypes(df),
                "formatOptions": self._get_index_format_options(df),
            },
        }

    def _get_column_dtypes(self, df):
        dtypes = []
        for col in df.columns:
            dtype = df[col].dtype
            if pd.api.types.is_integer_dtype(dtype):
                dtypes.append('int')
            elif pd.api.types.is_float_dtype(dtype):
                dtypes.append('float')
            elif pd.api.types.is_datetime64_any_dtype(dtype):
                dtypes.append(self._get_date_dtype(df[col]))
            else:
                dtypes.append(None)
        return dtypes

    def _get_index_dtypes(self, df):
        index = df.index
        nlevels = index.nlevels
        dtypes = []
        for level in range(nlevels):
            values = index.get_level_values(level)
            if pd.api.types.is_integer_dtype(values.dtype):
                dtypes.append('int')
            elif pd.api.types.is_float_dtype(values.dtype):
                dtypes.append('float')
            elif pd.api.types.is_datetime64_any_dtype(values.dtype):
                dtypes.append(self._get_date_dtype(values.to_series()))
            else:
                dtypes.append(None)
        return dtypes

    def _get_index_format_options(self, df):
        return [
            self.format_options.get(name)
            for name in df.index.names
        ]

    def _resolve_format_option(self, col):
        # exact match (flat string or full tuple)
        if col in self.format_options:
            return self.format_options[col]
        # prefix match for multi-index columns, longest first
        if isinstance(col, tuple):
            for length in range(len(col) - 1, 0, -1):
                prefix = col[:length]
                if prefix in self.format_options:
                    return self.format_options[prefix]
            # bare string as first-level prefix
            if col[0] in self.format_options:
                return self.format_options[col[0]]
        return None

    def _get_date_dtype(self, s: pd.Series):
        """Determine if datetime series should be formatted as date or datetime"""
        # Check if all non-null values have time component of 00:00:00
        s = s.dropna()
        if len(s) == 0:
            return "datetime"

        # Check if all times are midnight
        has_time = (s.dt.hour != 0) | (s.dt.minute != 0) | (s.dt.second != 0)

        return "datetime" if has_time.any() else "date"

    def _repr_html_(self) -> str:
        """Render as HTML for Jupyter display"""
        try:
            viewer_id = f"viewer-{uuid.uuid4()}"

            template = self._jinja_env.get_template("viewer.jinja.html")
            return template.render(
                viewer_id=viewer_id,
                payload=self.get_payload(),
                js_version=JS_VERSION,
                viewer_url=VIEWER_URL,
            )
        except Exception as e:
            return f"<div style='color: red;'>Error rendering data viewer: {e}</div>"

    @staticmethod
    def json_serializer(obj):
        if pd.api.types.is_scalar(obj) and pd.isna(obj):
            return None
        if hasattr(obj, "isoformat"):
            return obj.isoformat()
        return str(obj)


# Register the accessor
pd.api.extensions.register_dataframe_accessor("viewer")(ViewAccessor)
pd.api.extensions.register_series_accessor("viewer")(ViewAccessor)
