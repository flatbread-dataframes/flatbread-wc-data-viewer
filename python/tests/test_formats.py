import unittest

import pandas as pd

import flatbread
import flatbread.output.formats as fb_formats
from tests.test_settings import SettingsTestCase


EUR = {"style": "currency", "currency": "EUR"}
PERCENT = {"style": "percent"}


def column_formats(viewer):
    return viewer.data_spec["columns"]["formatOptions"]


def index_formats(viewer):
    return viewer.data_spec["index"]["formatOptions"]


def accessor_for(obj):
    from flatbread_dataviewer.accessor import ViewAccessor
    return ViewAccessor(obj)


class FormatsTestCase(SettingsTestCase):
    def setUp(self):
        super().setUp()
        # flatbread reads its formats from its own .flatbread.json: reread it in the temporary home
        flatbread.DEFAULTS.reload()
        self.addCleanup(flatbread.DEFAULTS.reload)
        self.df = pd.DataFrame({"price": [1.5], "share": [0.25], "name": ["x"]}).rename_axis("id")


# region columns
class TestFormatColumns(FormatsTestCase):
    def test_format_with_options(self):
        self.assertEqual(column_formats(self.viewer().format("price", EUR)), [EUR, None, None])

    def test_format_with_a_preset(self):
        self.assertEqual(column_formats(self.viewer().format("price", "currency_eur"))[0], EUR)

    def test_format_raises_when_called(self):
        with self.assertRaises(KeyError):
            self.viewer().format("cost", "currency_eur")
        with self.assertRaises(ValueError):
            self.viewer().format("price", "no_such_format")
        with self.assertRaises(ValueError):
            self.viewer().format("name", "currency_eur")

    def test_format_an_index_level_raises(self):
        with self.assertRaisesRegex(KeyError, "format_index"):
            self.viewer().format("id", EUR)

    def test_format_none_falls_through(self):
        viewer = self.viewer().format("price", EUR).format("price", None)
        self.assertEqual(column_formats(viewer)[0], None)

    def test_format_columns(self):
        viewer = self.viewer().format_columns({"pri": EUR, "share": "percentage"})
        formats = column_formats(viewer)
        self.assertEqual(formats[0], EUR)
        self.assertIsNotNone(formats[1])
        self.assertIsNone(formats[2])

    def test_format_columns_as_a_list(self):
        self.assertEqual(column_formats(self.viewer().format_columns([EUR, None, None])), [EUR, None, None])

    def test_format_columns_with_an_index_level_name_raises(self):
        with self.assertRaisesRegex(ValueError, "format_index"):
            self.viewer().format_columns({"id": EUR})

    def test_series(self):
        viewer = accessor_for(self.df["price"]).format("price", EUR)
        self.assertEqual(column_formats(viewer), [EUR])


# region index
class TestFormatIndex(FormatsTestCase):
    def test_by_name(self):
        self.assertEqual(index_formats(self.viewer().format_index(EUR, level="id")), [EUR])

    def test_unnamed_level(self):
        df = pd.DataFrame({"a": [1]}, index=[2024])
        self.assertEqual(index_formats(accessor_for(df).format_index(EUR)), [EUR])

    def test_by_position_in_a_multiindex(self):
        df = pd.DataFrame({"a": [1]}, index=pd.MultiIndex.from_tuples([("x", 1)]))
        self.assertEqual(index_formats(accessor_for(df).format_index(EUR, level=1)), [None, EUR])

    def test_none_falls_through(self):
        viewer = self.viewer().format_index(EUR).format_index(None)
        self.assertEqual(index_formats(viewer), [None])

    def test_format_index_levels(self):
        df = pd.DataFrame(
            {"a": [1]},
            index=pd.MultiIndex.from_tuples([("x", 2024, 0.5)], names=["k", "year", None]),
        )
        viewer = accessor_for(df).format_index_levels({"year": "plain_int", -1: PERCENT})
        self.assertEqual(
            index_formats(viewer),
            [None, fb_formats.expand_index_format(df, "year", "plain_int")[1], PERCENT],
        )

    def test_format_index_levels_as_a_list(self):
        viewer = self.viewer().format_index_levels([EUR])
        self.assertEqual(index_formats(viewer), [EUR])

    def test_format_index_levels_raises_when_called(self):
        with self.assertRaises(KeyError):
            self.viewer().format_index_levels({"nope": EUR})

    def test_dtypes_by_position(self):
        # get_level_values(0) would read the level named 0
        df = pd.DataFrame(
            {"a": [1]}, index=pd.MultiIndex.from_tuples([("x", 2024, 1.5)], names=[None, "year", 0])
        )
        self.assertEqual(accessor_for(df).data_spec["index"]["dtypes"], [None, "int", "float"])


# region resolution
class TestResolution(FormatsTestCase):
    def test_explicit_over_panels(self):
        self.df.attrs["flatbread"] = {
            "panels": {"price": {"type": "differences"}, "name": {"type": "differences"}},
        }
        formats = column_formats(self.viewer().format("price", EUR))
        self.assertEqual(formats[0], EUR)
        # name: only the panel applies
        self.assertEqual(formats[2], fb_formats.expand_format(self.df, "price", "signed_integer"))

    def test_no_smart_labels(self):
        df = pd.DataFrame({"diffuse": [1], "pct": [0.5]})
        self.assertEqual(column_formats(accessor_for(df)), [None, None])


if __name__ == "__main__":
    unittest.main()
