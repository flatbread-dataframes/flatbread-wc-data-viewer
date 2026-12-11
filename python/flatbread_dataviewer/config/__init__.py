import json
from pathlib import Path

from flatbread_dataviewer.config.service import ConfigService


DEFAULTS_PATH = Path(__file__).parent / "config.defaults.json"
DEFAULTS = ConfigService(".flatbread.json", DEFAULTS_PATH)

# the known settings: the keys of the package defaults, which a user's config file cannot extend
SETTINGS = tuple(json.loads(DEFAULTS_PATH.read_text())["dataviewer"])
