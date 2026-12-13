# flatbread-dataviewer

Pandas accessor for rendering DataFrames and Series
with the `<data-viewer>` web component.

## Installation

```bash
pip install flatbread-dataviewer
pip install flatbread-dataviewer[flatbread]   # also .format() and .format_columns()
```

Requires Python 3.12 or later and pandas 2.0 or later.

## Usage

```python
import flatbread_dataviewer

df.viewer                # render in Jupyter
df.viewer.get_json()     # JSON string for use with <data-viewer>
df.viewer.data_spec      # raw dict before serialization
```

## Viewing options

Options can be set in three ways, later ones overriding earlier ones:

1. a config file, `.flatbread.json`: in your home directory, and in the
   project (the nearest one in or above the working directory, up to 5
   levels, stopping at your home directory)
2. at runtime, for the rest of the session
3. on the accessor, for one view

They are resolved when the viewer renders, so a runtime change also
reaches a view set up before it.

### Config file

The viewer reads the `"dataviewer"` section of `.flatbread.json`, the
same file flatbread uses. `locale` and `na_rep` are also read from the
top level, where flatbread keeps them; the `"dataviewer"` section
overrides them.

```json
{
    "locale": "nl-NL",
    "na_rep": "-",
    "dataviewer": {
        "height": "400px",
        "cell_layout": "wrap",
        "clipboard_separator": "\t"
    }
}
```

### At runtime

```python
import flatbread_dataviewer as fdv

fdv.DEFAULTS.update_runtime({"dataviewer": {"height": "400px"}})
fdv.DEFAULTS.clear_runtime()   # back to the config files
fdv.DEFAULTS.reload()          # reread the config files (runtime updates are kept)
fdv.DEFAULTS.sources           # the files that were read
```

Runtime updates to `flatbread.DEFAULTS` do not reach the viewer, and the
other way round: each package reads the file itself.

### For one view

The setters return the accessor, so they chain, and the chain renders in
Jupyter:

```python
df.viewer.set_height("300px").set_cell_layout("wrap")
df.viewer.show_row_borders(False).show_filter_row(False)
df.viewer.hide_borders()
df.viewer.configure_display(height="300px", hide_row_borders=True)
df.viewer.settings   # the options as they apply now
```

`configure_display` takes the setting names below and raises on an
unknown name. An invalid `cell_layout` or `view` raises when it is set.
`None` (in a setter or `configure_display`) falls back to the config.

### Settings

| Setting | Setter | Default | |
|---|---|---|---|
| `height` | `set_height` | `"600px"` | a CSS length |
| `locale` | `set_locale` | the browser's | for numbers and dates, e.g. `"nl-NL"` |
| `na_rep` | `set_na_rep` | `"-"` | text for missing values |
| `cell_layout` | `set_cell_layout` | `"no-wrap"` | `"no-wrap"`, `"wrap"` or `"truncate"` |
| `view` | `set_view` | `"table"` | `"table"` or `"record"` |
| `hide_group_borders` | `show_group_borders` | `false` | borders between column groups |
| `hide_row_borders` | `show_row_borders` | `false` | borders between rows |
| `hide_thead_border` | `show_thead_border` | `false` | border below the header |
| `hide_index_border` | `show_index_border` | `false` | border after the index |
| `hide_filter_row` | `show_filter_row` | `false` | the row of filter inputs |
| `list_separator` | `set_list_separator` | `", "` | joins list values inside a cell |
| `clipboard_separator` | `set_clipboard_separator` | `";"` | joins values when a row or column is copied |

`hide_borders(hide=True)` sets all four border settings. `null` in a
config file unsets a setting: the viewer then uses its own default.

## Formatting

With the `[flatbread]` extra, columns and index levels are formatted with
flatbread's named formats:

```python
df.viewer.format("price", "currency_eur")
df.viewer.format("share", {"style": "percent", "maximumFractionDigits": 1})
df.viewer.format_columns({"price": "currency_eur", "pct": "percentage"})
df.viewer.format_index("plain_int")              # also levels without a name
df.viewer.format_index("percentage", level=1)    # by position or name
```

A format is a format name from flatbread's config (including your own
`formats` in `.flatbread.json`), or a dict of
[`Intl.NumberFormat`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/NumberFormat#options)
or [`Intl.DateTimeFormat`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat#options)
options. Keys are column labels or index level names.

`format_columns` takes the same forms as flatbread's `format_columns`:

- a string: the same format for every column
- a dict of names or patterns: a pattern matches a substring of a string
  label, a tuple prefix, or one level of a tuple label; when several
  patterns match, the last one wins
- a list: one format per column
- a callable that takes the frame and returns one of the above

An unknown key, an unknown format name or a format that does not fit the
column's dtype raises when `.format` is called. Without flatbread,
`.format` and `.format_columns` raise an `ImportError`.

For each column and index level, the first format that is set applies:

1. `.format` / `.format_columns`
2. `format_options` (see below)
3. formats flatbread stored on the frame (`attrs["flatbread"]`), e.g. for
   the percentage and difference panels it adds; used only when flatbread
   is imported

Formats are not detected from column names (flatbread's "smart labels").

### Format options (deprecated)

Before `.format`, per-column formatting was set via
`df.viewer.format_options`. It still works, also without flatbread, but
`.format` replaces it.

```python
df.viewer.format_options = {
    "revenue": {"style": "currency", "currency": "EUR"},
    "growth":  {"style": "percent", "maximumFractionDigits": 1},
}
```

For MultiIndex columns, keys can be tuple prefixes. Given a column
`("Sales", "Q1", "Actual")`, the accessor resolves in order:

1. `("Sales", "Q1", "Actual")` — exact match
2. `("Sales", "Q1")` — prefix
3. `"Sales"` — first-level prefix

Format options are stored in `df.attrs` and survive copy
operations, but not pickling or parquet serialization.

## Jupyter integration

In Jupyter, `df.viewer` renders an interactive `<data-viewer>`
inline. The web component is loaded from jsDelivr: the newest 1.x
release of the JS, so an internet connection is required.

To load the JS from elsewhere, for instance the GitHub Pages build of
`main` while working on the JS, set `VIEWER_URL` on the accessor module:

```python
import flatbread_dataviewer.accessor as accessor
accessor.VIEWER_URL = "https://flatbread-dataframes.github.io/flatbread-wc-data-viewer/src/viewer.js"
```

Built-in clipboard behavior:
- Click a cell or record field → copies value
- Shift+click a row → copies row values (joined by `clipboard_separator`)
- Ctrl+click a column → copies column values (joined by `clipboard_separator`)

## Data spec

`df.viewer.data_spec` returns a dict with this shape:

```json
{
    "values": [[...], ...],
    "columns": {
        "values": [...],
        "names": [...],
        "dtypes": [...],
        "formatOptions": [...]
    },
    "index": {
        "values": [...],
        "names": [...],
        "dtypes": [...],
        "formatOptions": [...]
    }
}
```

Recognized dtypes: `"int"`, `"float"`, `"date"`, `"datetime"`, or
`null` (string/other). Datetime columns where all times are midnight
are classified as `"date"`.

## Dependencies

- pandas >= 2.0
- jinja2
- optional: flatbread >= 0.5.0 (the `[flatbread]` extra), for `.format`,
  `.format_columns` and `.format_index`
