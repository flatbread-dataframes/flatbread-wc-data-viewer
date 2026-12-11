import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pandas as pd

import flatbread_dataviewer.accessor as accessor
from flatbread_dataviewer.config import DEFAULTS_PATH, SETTINGS, ConfigService


FILENAME = ".test-dataviewer.json"


class SettingsTestCase(unittest.TestCase):
    """Runs against the package defaults and a project config file in a temporary
    directory, so no .flatbread.json on this machine is read.
    """
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name).resolve()
        self.home = self.root / "home"
        self.project = self.home / "project"
        self.project.mkdir(parents=True)

        self.config = ConfigService(FILENAME, DEFAULTS_PATH)
        self._patches = [
            mock.patch.object(Path, "home", return_value=self.home),
            mock.patch.object(accessor, "DEFAULTS", self.config),
        ]
        for patch in self._patches:
            patch.start()
        self._old_cwd = os.getcwd()
        os.chdir(self.project)

        self.df = pd.DataFrame({"a": [1, 2]})

    def tearDown(self):
        os.chdir(self._old_cwd)
        for patch in self._patches:
            patch.stop()
        self._tmp.cleanup()

    def write_project_config(self, content):
        (self.project / FILENAME).write_text(json.dumps(content))
        self.config.reload()

    def viewer(self):
        return accessor.ViewAccessor(self.df)


# region resolution
class TestResolution(SettingsTestCase):
    def test_package_defaults(self):
        self.assertEqual(self.viewer().settings, {"height": "600px", "clipboard_separator": ";"})

    def test_shared_settings_from_the_root(self):
        self.write_project_config({"locale": "nl-NL", "na_rep": "", "hide_row_borders": True})
        settings = self.viewer().settings
        self.assertEqual(settings["locale"], "nl-NL")
        self.assertEqual(settings["na_rep"], "")
        # borders are not shared with flatbread
        self.assertNotIn("hide_row_borders", settings)

    def test_section_overrides_the_root(self):
        self.write_project_config({"locale": "nl-NL", "dataviewer": {"locale": "en-US"}})
        self.assertEqual(self.viewer().settings["locale"], "en-US")

    def test_runtime_overrides_the_files(self):
        self.write_project_config({"dataviewer": {"height": "400px"}})
        self.config.update_runtime({"dataviewer": {"height": "500px"}})
        self.assertEqual(self.viewer().settings["height"], "500px")

    def test_chain_overrides_the_config(self):
        self.config.update_runtime({"dataviewer": {"height": "500px"}})
        self.assertEqual(self.viewer().set_height("300px").settings["height"], "300px")

    def test_none_in_the_chain_falls_back_to_the_config(self):
        self.assertEqual(self.viewer().set_height("300px").set_height(None).settings["height"], "600px")

    def test_null_in_the_config_unsets(self):
        self.write_project_config({"dataviewer": {"height": None}})
        self.assertNotIn("height", self.viewer().settings)

    def test_resolved_at_render(self):
        viewer = self.viewer().set_cell_layout("wrap")
        self.config.update_runtime({"dataviewer": {"height": "500px"}})
        self.assertEqual(viewer.settings["height"], "500px")


# region setters
class TestSetters(SettingsTestCase):
    def test_setters_return_the_accessor(self):
        viewer = self.viewer()
        self.assertIs(viewer.set_height("1px"), viewer)
        self.assertIs(viewer.hide_borders(), viewer)
        self.assertIs(viewer.show_filter_row(False), viewer)
        self.assertIs(viewer.configure_display(view="record"), viewer)

    def test_show_sets_the_hide_setting(self):
        settings = self.viewer().show_row_borders(False).show_filter_row(False).settings
        self.assertIs(settings["hide_row_borders"], True)
        self.assertIs(settings["hide_filter_row"], True)

    def test_show_overrides_hide_in_the_config(self):
        self.config.update_runtime({"dataviewer": {"hide_row_borders": True}})
        self.assertIs(self.viewer().show_row_borders().settings["hide_row_borders"], False)

    def test_show_none_falls_back_to_the_config(self):
        self.config.update_runtime({"dataviewer": {"hide_row_borders": True}})
        viewer = self.viewer().show_row_borders().show_row_borders(None)
        self.assertIs(viewer.settings["hide_row_borders"], True)

    def test_hide_borders(self):
        settings = self.viewer().hide_borders().settings
        for key in ("hide_group_borders", "hide_row_borders", "hide_thead_border", "hide_index_border"):
            self.assertIs(settings[key], True)
        self.assertNotIn("hide_filter_row", settings)

    def test_invalid_choice_raises(self):
        with self.assertRaises(ValueError):
            self.viewer().set_cell_layout("nowrap")
        with self.assertRaises(ValueError):
            self.viewer().set_view("records")

    def test_configure_display(self):
        settings = self.viewer().configure_display(height="300px", hide_row_borders=True).settings
        self.assertEqual(settings["height"], "300px")
        self.assertIs(settings["hide_row_borders"], True)

    def test_configure_display_takes_every_setting(self):
        self.viewer().configure_display(**{key: None for key in SETTINGS})

    def test_configure_display_unknown_setting_raises_and_sets_nothing(self):
        viewer = self.viewer()
        with self.assertRaises(TypeError):
            viewer.configure_display(height="300px", hight="300px")
        self.assertEqual(viewer.settings["height"], "600px")

    def test_configure_display_invalid_value_raises_and_sets_nothing(self):
        viewer = self.viewer()
        with self.assertRaises(ValueError):
            viewer.configure_display(height="300px", view="grid")
        self.assertEqual(viewer.settings["height"], "600px")


# region template
class TestTemplate(SettingsTestCase):
    def test_attributes(self):
        settings = {"height": "300px", "na_rep": "", "hide_row_borders": True,
                    "hide_filter_row": False, "clipboard_separator": ","}
        self.assertEqual(
            accessor.ViewAccessor._attributes(settings),
            {"height": "300px", "na-rep": "", "hide-row-borders": ""},
        )

    def test_attributes_match_the_viewer(self):
        # every setting except the template's own is an observed attribute of <flatbread-data-viewer>
        viewer_js = Path(accessor.__file__).parents[2] / "src" / "viewer.js"
        if not viewer_js.is_file():
            self.skipTest("viewer.js is not in this checkout")
        observed = viewer_js.read_text().split("observedAttributes")[1].split("]")[0]
        for key in SETTINGS:
            if key not in accessor.TEMPLATE_SETTINGS:
                self.assertIn(f'"{key.replace("_", "-")}"', observed)

    def test_rendered(self):
        html = self.viewer().set_cell_layout("wrap").show_row_borders(False)._repr_html_()
        self.assertIn('"cell-layout": "wrap"', html)
        self.assertIn('"hide-row-borders": ""', html)
        self.assertIn('"height": "600px"', html)
        self.assertIn('const CLIPBOARD_SEPARATOR = ";"', html)

    def test_rendered_clipboard_separator(self):
        html = self.viewer().set_clipboard_separator("\t")._repr_html_()
        self.assertIn('const CLIPBOARD_SEPARATOR = "\\t"', html)
        self.assertNotIn("clipboard-separator", html)

    def test_clipboard_separator_unset_in_the_config(self):
        self.write_project_config({"dataviewer": {"clipboard_separator": None}})
        self.assertIn('const CLIPBOARD_SEPARATOR = ";"', self.viewer()._repr_html_())


if __name__ == "__main__":
    unittest.main()
