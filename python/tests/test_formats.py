import importlib.util
import subprocess
import sys
import unittest
from unittest import mock

import pandas as pd

from tests.test_settings import SettingsTestCase


HAS_FLATBREAD = importlib.util.find_spec("flatbread") is not None
# what import sees when flatbread is not installed
WITHOUT_FLATBREAD = {"flatbread": None, "flatbread.output": None, "flatbread.output.formats": None}

EUR = {"style": "currency", "currency": "EUR"}
PERCENT = {"style": "percent"}


def column_formats(viewer):
    return viewer.data_spec["columns"]["formatOptions"]


def index_formats(viewer):
    return viewer.data_spec["index"]["formatOptions"]


# region without flatbread
class TestWithoutFlatbread(SettingsTestCase):
    def setUp(self):
        super().setUp()
        patch = mock.patch.dict(sys.modules, WITHOUT_FLATBREAD)
        patch.start()
        self.addCleanup(patch.stop)

    def test_format_raises(self):
        with self.assertRaisesRegex(ImportError, r"df\.viewer\.format needs flatbread.*\[flatbread\]"):
            self.viewer().format("a", PERCENT)

    def test_format_index_raises(self):
        with self.assertRaisesRegex(ImportError, r"df\.viewer\.format_index needs flatbread>=0\.5\.0"):
            self.viewer().format_index(PERCENT)

    def test_format_columns_raises(self):
        with self.assertRaisesRegex(ImportError, r"df\.viewer\.format_columns needs flatbread"):
            self.viewer().format_columns({"a": PERCENT})

    def test_format_options_still_apply(self):
        df = pd.DataFrame({"a": [1], "b": [2]}).rename_axis("id")
        df.viewer.format_options = {"a": PERCENT, "id": EUR}
        viewer = df.viewer
        self.assertEqual(column_formats(viewer), [PERCENT, None])
        self.assertEqual(index_formats(viewer), [EUR])


class TestNoImportOnRender(unittest.TestCase):
    def test_rendering_a_plain_frame_does_not_import_flatbread(self):
        code = (
            "import sys, pandas as pd, flatbread_dataviewer\n"
            "pd.DataFrame({'a': [1]}).viewer._repr_html_()\n"
            "assert 'flatbread' not in sys.modules\n"
        )
        subprocess.run([sys.executable, "-c", code], check=True)


# region with flatbread
@unittest.skipUnless(HAS_FLATBREAD, "flatbread is not installed")
class TestWithFlatbread(SettingsTestCase):
    def setUp(self):
        super().setUp()
        # flatbread reads its formats from its own .flatbread.json: reread it in the temporary home
        import flatbread
        flatbread.DEFAULTS.reload()
        self.addCleanup(flatbread.DEFAULTS.reload)
        self.df = pd.DataFrame({"price": [1.5], "share": [0.25], "name": ["x"]}).rename_axis("id")

    def test_format_with_options(self):
        self.assertEqual(column_formats(self.viewer().format("price", EUR)), [EUR, None, None])

    def test_format_with_a_preset(self):
        self.assertEqual(column_formats(self.viewer().format("price", "currency_eur"))[0], EUR)

    def test_format_an_index_level(self):
        self.assertEqual(index_formats(self.viewer().format("id", EUR)), [EUR])

    def test_format_index_unnamed_level(self):
        df = pd.DataFrame({"a": [1]}, index=[2024])
        self.assertEqual(index_formats(accessor_for(df).format_index(EUR)), [EUR])

    def test_format_index_by_position_in_a_multiindex(self):
        df = pd.DataFrame({"a": [1]}, index=pd.MultiIndex.from_tuples([("x", 1)]))
        self.assertEqual(index_formats(accessor_for(df).format_index(EUR, level=1)), [None, EUR])

    def test_format_index_over_format(self):
        self.assertEqual(index_formats(self.viewer().format("id", PERCENT).format_index(EUR)), [EUR])

    def test_format_index_none_falls_through(self):
        viewer = self.viewer().format("id", PERCENT).format_index(EUR).format_index(None)
        self.assertEqual(index_formats(viewer), [PERCENT])

    def test_format_raises_when_called(self):
        with self.assertRaises(KeyError):
            self.viewer().format("cost", "currency_eur")
        with self.assertRaises(ValueError):
            self.viewer().format("price", "no_such_format")
        with self.assertRaises(ValueError):
            self.viewer().format("name", "currency_eur")

    def test_format_none_falls_through(self):
        self.df.viewer.format_options = {"price": PERCENT}
        viewer = self.viewer().format("price", EUR).format("price", None)
        self.assertEqual(column_formats(viewer)[0], PERCENT)

    def test_format_columns(self):
        viewer = self.viewer().format_columns({"pri": EUR, "share": "percentage"})
        formats = column_formats(viewer)
        self.assertEqual(formats[0], EUR)
        self.assertIsNotNone(formats[1])
        self.assertIsNone(formats[2])

    def test_format_columns_as_a_list(self):
        self.assertEqual(column_formats(self.viewer().format_columns([EUR, None, None])), [EUR, None, None])

    def test_series(self):
        viewer = accessor_for(self.df["price"]).format("price", EUR)
        self.assertEqual(column_formats(viewer), [EUR])

    def test_order(self):
        # per key the first that is set: .format, format_options, attrs formats, panels
        self.df.attrs["flatbread"] = {
            "formats": {"price": "percentage", "share": "percentage"},
            "panels": {"price": {"type": "differences"}, "share": {"type": "differences"},
                       "name": {"type": "differences"}},
        }
        self.df.viewer.format_options = {"price": PERCENT, "share": PERCENT}
        formats = column_formats(self.viewer().format("price", EUR))
        self.assertEqual(formats[0], EUR)       # .format
        self.assertEqual(formats[1], PERCENT)   # format_options
        # name: only the panel applies
        import flatbread.output.formats as fb_formats
        self.assertEqual(formats[2], fb_formats.expand_format(self.df, "price", "signed_integer"))

    def test_attrs_formats_over_panels(self):
        self.df.attrs["flatbread"] = {
            "formats": {"share": "percentage"},
            "panels": {"share": {"type": "differences"}},
        }
        import flatbread.output.formats as fb_formats
        self.assertEqual(column_formats(self.viewer())[1], fb_formats.expand_format(self.df, "share", "percentage"))

    def test_no_smart_labels(self):
        df = pd.DataFrame({"diffuse": [1], "pct": [0.5]})
        self.assertEqual(column_formats(accessor_for(df)), [None, None])


def accessor_for(obj):
    from flatbread_dataviewer.accessor import ViewAccessor
    return ViewAccessor(obj)


if __name__ == "__main__":
    unittest.main()
