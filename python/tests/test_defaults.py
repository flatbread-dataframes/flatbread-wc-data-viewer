import json
import unittest
from pathlib import Path

import flatbread_dataviewer as fdv


# read the file itself: fdv.DEFAULTS also merges any .flatbread.json on this machine
DEFAULTS_PATH = Path(fdv.config.__file__).parent / "config.defaults.json"


class TestPackageDefaults(unittest.TestCase):
    def setUp(self):
        self.settings = json.loads(DEFAULTS_PATH.read_text())["dataviewer"]

    def test_exported(self):
        self.assertIsInstance(fdv.DEFAULTS, fdv.config.ConfigService)

    def test_settings_are_snake_case(self):
        # the template maps each setting to an attribute by replacing "_" with "-"
        for key in self.settings:
            self.assertRegex(key, r"^[a-z]+(_[a-z]+)*$")

    def test_current_behaviour(self):
        self.assertEqual(self.settings["height"], "600px")
        self.assertEqual(self.settings["clipboard_separator"], ";")


if __name__ == "__main__":
    unittest.main()
