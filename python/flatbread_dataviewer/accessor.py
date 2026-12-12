import base64
import gzip
import json
import sys
import uuid
from pathlib import Path
from typing import Self

import numpy as np
import pandas as pd
from jinja2 import Environment, FileSystemLoader

from flatbread_dataviewer.config import DEFAULTS, SETTINGS

# gzip level for the notebook payload: 6 is about as small as 9 at less than half the time
COMPRESS_LEVEL = 6

# major version of the data-viewer JS this accessor works with; the template loads its newest release
JS_VERSION = "1"
# load the JS from here instead, e.g. the GitHub Pages build of main while working on the JS
VIEWER_URL = None

def flatbread_formats(method: str | None = None):
    """flatbread's format functions (flatbread.output.formats), or None without flatbread.

    Imported only for .format and .format_columns (given their name as method, they raise
    without flatbread). At render, flatbread is used only when it is already imported: a frame
    can only carry attrs["flatbread"] when flatbread made it, and so rendering a plain frame
    does not import flatbread (and register df.pita) as a side effect.
    """
    if method is None and "flatbread" not in sys.modules:
        return None
    # the flatbread function each method needs, and the first flatbread version that has it
    required, version = {"format_index": ("expand_index_format", "0.5.0")}.get(
        method, ("resolve_html_formats", "0.4.0")
    )
    try:
        import flatbread.output.formats as formats
        getattr(formats, required)
        return formats
    except (ImportError, AttributeError) as error:
        if method is None:
            return None
        raise ImportError(
            f"df.viewer.{method} needs flatbread>={version}: pip install flatbread-dataviewer[flatbread]"
        ) from error


# settings also read from the root of .flatbread.json, shared with flatbread; the dataviewer section overrides them
SHARED_SETTINGS = ("locale", "na_rep")
# settings the template uses itself instead of passing them on as viewer attributes
TEMPLATE_SETTINGS = ("clipboard_separator",)
# the values the viewer accepts, checked when set so the error is not swallowed by _repr_html_
CHOICES = {
    "cell_layout": ("no-wrap", "wrap", "truncate"),
    "view": ("table", "record"),
}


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

    Viewing options come from the "dataviewer" section of .flatbread.json (user and
    project level), from `flatbread_dataviewer.DEFAULTS.update_runtime(...)`, and for one
    view from the chainable setters. They are resolved when the viewer renders.

    Format options can be set via `df.viewer.format_options` to control number/date
    formatting per column. Keys are column names (or tuple prefixes for MultiIndex
    columns), values are dicts passed through to the viewer's formatter.

    Usage:
        df.viewer                                   # renders in Jupyter
        df.viewer.set_height("300px").set_cell_layout("wrap")
        df.viewer.configure_display(hide_row_borders=True)
        df.viewer.format("price", "currency_eur")   # needs flatbread
        df.viewer.get_json()                        # JSON string for <data-viewer src="...">
        df.viewer.data_spec                         # raw dict before serialization
        df.viewer.format_options = {...}            # set per-column formatting
    """
    def __init__(self, pandas_obj):
        self._obj = pandas_obj
        template_dir = Path(__file__).parent / "templates"
        self._jinja_env = Environment(loader=FileSystemLoader(template_dir))
        # settings for this view, set through the chain; None falls back to the config
        self._settings = {}
        # format options per column label or index level name, set through the chain
        self._formats = {}
        # format options per index level position, set through format_index
        self._index_formats = {}

    @property
    def data_spec(self):
        """Return the data dict that would be consumed by the viewer.

        Returns a dict with keys: 'values', 'columns', 'index'.
        Both 'columns' and 'index' are dicts containing
        'values', 'names', 'dtypes', and 'formatOptions'.
        """
        return self._prepare_data()

    @property
    def settings(self) -> dict:
        """The viewing options as they apply now.

        Resolved from package defaults, user config, project config, runtime updates and
        the setters on this accessor, later ones overriding earlier ones. Settings that
        are not set (None) are absent: the viewer then uses its own default.
        """
        config = DEFAULTS.config
        return (
            {key: config[key] for key in SHARED_SETTINGS if config.get(key) is not None}
            | {key: value for key, value in config["dataviewer"].items() if value is not None}
            | {key: value for key, value in self._settings.items() if value is not None}
        )

    # region settings
    def configure_display(self, **kwargs) -> Self:
        """Set several viewing options at once.

        Takes the setting names of the "dataviewer" section of .flatbread.json: height,
        locale, na_rep, cell_layout, view, hide_group_borders, hide_row_borders,
        hide_thead_border, hide_index_border, hide_filter_row, list_separator,
        clipboard_separator. None falls back to the config.

        Raises on an unknown setting or an invalid value, before anything is set.

        Examples
        --------
        >>> df.viewer.configure_display(height="300px", hide_row_borders=True)
        """
        unknown = kwargs.keys() - set(SETTINGS)
        if unknown:
            raise TypeError(f"configure_display() got unknown settings: {', '.join(sorted(unknown))}")
        for key, value in kwargs.items():
            self._validate(key, value)
        self._settings.update(kwargs)
        return self

    def set_height(self, height: str | None) -> Self:
        """Set the height of the viewer as a CSS length, e.g. "400px" """
        return self._set("height", height)

    def set_locale(self, locale: str | None) -> Self:
        """Set the locale for number and date formatting, e.g. "nl-NL" """
        return self._set("locale", locale)

    def set_na_rep(self, na_rep: str | None) -> Self:
        """Set the text shown for missing values"""
        return self._set("na_rep", na_rep)

    def set_cell_layout(self, cell_layout: str | None) -> Self:
        """Set how cells handle long text: "no-wrap", "wrap" or "truncate" """
        return self._set("cell_layout", cell_layout)

    def set_view(self, view: str | None) -> Self:
        """Show the data as a "table" or one "record" at a time"""
        return self._set("view", view)

    def set_list_separator(self, separator: str | None) -> Self:
        """Set the separator that joins list values inside a cell"""
        return self._set("list_separator", separator)

    def set_clipboard_separator(self, separator: str | None) -> Self:
        """Set the separator between values when a row or column is copied"""
        return self._set("clipboard_separator", separator)

    def hide_borders(self, hide: bool | None = True) -> Self:
        """Hide all borders: between column groups, between rows, below the header and after the index"""
        for key in ("hide_group_borders", "hide_row_borders", "hide_thead_border", "hide_index_border"):
            self._set(key, hide)
        return self

    def show_group_borders(self, show: bool | None = True) -> Self:
        """Show or hide the vertical borders between column groups"""
        return self._set("hide_group_borders", self._negate(show))

    def show_row_borders(self, show: bool | None = True) -> Self:
        """Show or hide the horizontal borders between rows"""
        return self._set("hide_row_borders", self._negate(show))

    def show_thead_border(self, show: bool | None = True) -> Self:
        """Show or hide the border below the header"""
        return self._set("hide_thead_border", self._negate(show))

    def show_index_border(self, show: bool | None = True) -> Self:
        """Show or hide the border between the index and the data"""
        return self._set("hide_index_border", self._negate(show))

    def show_filter_row(self, show: bool | None = True) -> Self:
        """Show or hide the row of filter inputs below the header"""
        return self._set("hide_filter_row", self._negate(show))

    def _set(self, key, value) -> Self:
        self._validate(key, value)
        self._settings[key] = value
        return self

    @staticmethod
    def _validate(key, value):
        if value is not None and key in CHOICES and value not in CHOICES[key]:
            raise ValueError(f"{key} must be one of {', '.join(CHOICES[key])}; got {value!r}")

    @staticmethod
    def _negate(show):
        # the settings say "hide"; None stays None (falls back to the config)
        return None if show is None else not show

    @staticmethod
    def _attributes(settings) -> dict:
        """The viewer's attributes: kebab-case names, True as an empty value, False left out"""
        return {
            key.replace("_", "-"): "" if value is True else str(value)
            for key, value in settings.items()
            if key not in TEMPLATE_SETTINGS and value is not False
        }

    # region format
    def format(self, key, format_spec: str | dict | None) -> Self:
        """Set the format of a column or index level. Needs flatbread.

        Parameters
        ----------
        key : Any
            Column label or index level name.
        format_spec : str | dict | None
            A preset or output format name from flatbread's config (e.g. "currency_eur",
            "percentage"), or a dict of Intl.NumberFormat / DateTimeFormat options.
            None falls back to format_options and flatbread's metadata.

        Raises when called: on an unknown key or name, or a preset that does not fit the dtype.

        Examples
        --------
        >>> df.viewer.format("price", "currency_eur").format("share", {"style": "percent"})
        """
        formats = flatbread_formats("format")
        self._formats[key] = formats.expand_format(self._obj, key, format_spec)
        return self

    def format_index(self, format_spec: str | dict | None, level=0) -> Self:
        """Set the format of an index level, by position or name. Needs flatbread>=0.5.0.

        Unlike .format, this reaches levels without a name, and levels that share a name.

        Parameters
        ----------
        format_spec : str | dict | None
            A preset or output format name from flatbread's config (e.g. "plain_int"),
            or a dict of Intl.NumberFormat / DateTimeFormat options. None falls back to
            .format, format_options and flatbread's metadata.
        level : Any, default 0
            Level name or position. A name is looked up first, as in pandas.

        Raises when called: on an unknown level or name, or a preset that does not fit the dtype.

        Examples
        --------
        >>> df.viewer.format_index("plain_int")
        >>> df.viewer.format_index({"style": "percent"}, level=1)
        """
        formats = flatbread_formats("format_index")
        position, options = formats.expand_index_format(self._obj, level, format_spec)
        self._index_formats[position] = options
        return self

    def format_columns(self, formats_spec) -> Self:
        """Set the format of several columns and index levels at once. Needs flatbread.

        Parameters
        ----------
        formats_spec : str, dict, list or callable
            - str: the same format for every column
            - dict: names or patterns to formats, matched against column labels and
              index level names (a substring of a string label, a tuple prefix, or one
              level of a tuple label); when several patterns match, the last one wins
            - list: one format per column, in column order
            - callable: takes the frame and returns one of the above

        Examples
        --------
        >>> df.viewer.format_columns({"price": "currency_eur", "pct": "percentage"})
        """
        formats = flatbread_formats("format_columns")
        self._formats.update(formats.expand_formats(self._obj, formats_spec))
        return self

    @property
    def format_options(self):
        """Per-column format options stored in df.attrs.

        Deprecated: use .format() and .format_columns(), which take precedence over these.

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
        column_formats, index_formats = self._resolve_formats(df)

        return {
            "values": [
                [clean_value(cell) for cell in row]
                for row in df.values.tolist()
            ],
            "columns": {
                "values": list(df.columns),
                "names": list(df.columns.names),
                "dtypes": self._get_column_dtypes(df),
                "formatOptions": column_formats,
            },
            "index": {
                "values": list(df.index),
                "names": list(df.index.names),
                "dtypes": self._get_index_dtypes(df),
                "formatOptions": index_formats,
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

    def _resolve_formats(self, df):
        """Format options per column and per index level. Per key, the first that is set:
        .format / .format_columns, format_options, then flatbread's attrs formats and panels.
        """
        column_formats = [self._resolve_format_option(col) for col in df.columns]
        index_formats = self._get_index_format_options(df)
        formats = flatbread_formats()
        if formats is None:
            return column_formats, index_formats
        legacy = dict(zip(df.columns, column_formats)) | dict(zip(df.index.names, index_formats))
        # None or {} from .format is not set: it must not hide format_options
        explicit = legacy | {key: options for key, options in self._formats.items() if options}
        if not self._index_formats:
            # leave explicit_index out: flatbread before 0.5.0 does not take it
            return formats.resolve_html_formats(df, explicit, smart_labels=False)
        return formats.resolve_html_formats(
            df, explicit, smart_labels=False, explicit_index=self._index_formats
        )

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
            settings = self.settings

            template = self._jinja_env.get_template("viewer.jinja.html")
            return template.render(
                viewer_id=viewer_id,
                payload=self.get_payload(),
                js_version=JS_VERSION,
                viewer_url=VIEWER_URL,
                attributes=self._attributes(settings),
                # null in a config file unsets it, but the clipboard handlers need a separator
                clipboard_separator=settings.get("clipboard_separator", ";"),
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
