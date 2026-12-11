from pathlib import Path

from flatbread_dataviewer.config.service import ConfigService


DEFAULTS = ConfigService(".flatbread.json", Path(__file__).parent / "config.defaults.json")
