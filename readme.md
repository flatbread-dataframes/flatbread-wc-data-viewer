# wc-data-viewer

A vanilla JavaScript web component for viewing tabular data with support for multi-index structures.

## Features

- Filter and sort rows/columns
- Multi-index support for both rows and columns
- Record view for detailed row inspection
- Column visibility controls
- Cell layout control: no-wrap or truncate
- Keyboard navigation
- Locale-aware number/date formatting

## Usage

```html
<data-viewer 
    src="data/example.json"
    locale="nl-NL"
    height="600px">
</data-viewer>
```

Load the component:
```html
<script type="module" src="src/viewer.js"></script>
```

## Attributes

- `src` - JSON data source URL
- `locale` - Format locale (default: "default")
- `na-rep` - Null value representation (default: "-")
- `list-separator` - Separator between the items of lists and objects in values, used as given (default: ", ")
- `height` - Component height (default: "600px")
- `view` - Display mode: "table" or "record"
- `hide-group-borders` - Hide column group borders
- `hide-row-borders` - Hide row borders
- `hide-index-border` - Hide index/data separator
- `hide-thead-border` - Hide header border
- `hide-filter-row` - Hide filter inputs
- `cell-layout` - Cell layout:
    - "no-wrap" (default, columns fit their widest value)
    - "truncate" (columns fit their header; longer text is cut off with an ellipsis, numbers and dates are never cut off)
    - "wrap" (text wraps within its column)
    - also the `cellLayout` key of the state (see [API](#api))

## CSS Custom Properties

```css
data-viewer {
    --cursor: pointer;
    --border-color: currentColor;
    --axes-width: 2px;
    --extract-color: Highlight;   /* the row or column a Shift or Ctrl+click sends, while the key is held */
}
```

## Events

Events identify rows and columns by their label and their position in the data, never by their position on screen, so they stay valid when rows are sorted or filtered and columns are hidden:

```js
{ loc, iloc }   // loc: the label (a tuple on a multi-index); iloc: the position in the data (pandas iloc)
```

A level is identified the same way: `{ loc: name, iloc: level }` (`loc` is `null` for an unnamed level). A group (an upper level of a multi-index) has only `loc`, its leading part of the tuple, since the rows or columns in a group need not be adjacent in the data.

`value` is the raw value from the data and `text` is the text as shown (formatted). `values` and `texts` in `row-data` and `column-data` are their counterparts.

| Event | When | `detail` |
|---|---|---|
| `data-changed` | Data loaded or updated | The `Data` object |
| `state-changed` | Columns, filters, sort, column widths or cell layout changed, by the user or through the API | `{ state, source }`, see [API](#api) |
| `cell-click` | Click on a cell | `{ source, value, text, ... }`, see below |
| `row-data` | Shift+click on a row | `{ row, columns, values, texts }` |
| `column-data` | Ctrl+click on a column | `{ column, dtype, rows, values, texts }`; on an index level `{ level, dtype, rows, values, texts }` |
| `field-click` | Click on a field in the record view | `{ source, value, text, dtype, row, column }` |

`cell-click` by `source`:

| `source` | Cell | Also in `detail` |
|---|---|---|
| `"values"` | A value | `row`, `column` |
| `"index"` | An index value | `row`, `level`; a group cell has `row: { loc }` |
| `"column"` | A column label | `column`; a group label has `column: { loc }` and `level` |
| `"index-name"`, `"column-name"` | A level name | `level` |

`row-data` and `column-data` hold what is shown: the visible columns and the rows under the current filters, in the order on screen. `columns` and `rows` are the identities of the entries in `values` and `texts`, in the same order. In `field-click`, `value` and `text` are those of the field's value, also when its label is clicked (`source`: `"field-label"` or `"field-value"`).

## API

Filters, sort and columns are set and read by label, like the identities in the events.

- A **column** is its label: a scalar on a flat axis, a tuple on a multi-index (`["2024", "Q1"]`). On a multi-index a shorter tuple is a group (`["2024"]`: every column under 2024).
- An **index level** is `{ level: name }` or `{ ilevel: n }` (its position; for unnamed levels or repeated names).
- Labels match exactly: `2024` and `"2024"` are different labels.
- Unknown labels are left out with a `console.warn`. A filter or sort on a repeated column label uses the first match (warned); a column selection takes every match.
- A sort is a list of levels: the first decides, the next one decides its ties, and so on; rows that tie on every level keep their order in the data. A level with a bad direction, an unknown label or a column or level that is already in the list is left out with a `console.warn`; the rest is applied. A `sort` that is not a list is warned and ignored.

```js
viewer.selectedColumns = ["naam", "jaar"]          // the visible columns; [] shows only the index, null all columns
viewer.hideColumns([["organisatie"]])               // a group on a multi-index
viewer.showColumns(["jaar"])

viewer.filters = [{ column: "jaar", expression: "2023, 2024" }, { level: "land", expression: "NL" }]
viewer.setFilter({ ilevel: 0 }, "a")                // a blank expression removes the filter
viewer.clearFilters()

viewer.sort = [{ column: "jaar", direction: "desc" }, { column: "naam", direction: "asc" }] // [] for no sort

viewer.widths = [{ column: "naam", width: 240 }]    // px; [] gives every column its automatic width
viewer.cellLayout = "wrap"                          // the cell-layout attribute

// All of it as plain data, e.g. for a quick selection or a saved setting
const saved = viewer.state                          // { columns, filters, sort, widths, cellLayout }
viewer.state = { columns: ["naam"] }                // partial: keys left out are kept
viewer.state = saved                                // one update and one render
viewer.state = FlatbreadDataViewer.initialState     // all columns, no filters, no sort, automatic widths
```

`state =` merges: a state saved from the getter has every key and replaces everything; a hand-written preset with only `filters` keeps the columns and the sort. For a preset that should replace, start from the initial state:

```js
const profiles = {
    "Current year": { filters: [{ column: "jaar", expression: "2024" }] },           // keeps the columns
    "Overview": { ...FlatbreadDataViewer.initialState, columns: ["naam", "jaar"] },  // replaces everything
}
viewer.state = profiles["Overview"]
```

`initialState` leaves out `cellLayout`: the layout is a display preference and stays when a host resets the state.

`state-changed` fires after every change of columns, filters, sort, column widths or cell layout, with `detail.state` (the full state, as the getter returns it) and `detail.source`: `"user"` (filter row, sort buttons, column selector, header ✕, resizing a column, the layout popover) or `"api"` (the properties and methods below, and the `cell-layout` attribute). It fires on every keystroke in a filter, and once at the end of a column resize. A `state =` fires it once, whichever keys it sets. It does not fire for state set before the data arrives, nor when new data resets the state: `data-changed` covers both.

| Property / method | Value |
|---|---|
| `selectedColumns` | Labels of the visible columns, in data order |
| `hideColumns(labels)`, `showColumns(labels)` | Hide or show columns or groups |
| `filters` | `[{ column \| level \| ilevel, expression }]`; the getter names a level by its name when the name is unique |
| `setFilter(target, expression)`, `clearFilters()` | One filter; all filters |
| `sort` | `[{ column \| level \| ilevel, direction }]`, first level first; `[]` for no sort |
| `widths` | `[{ column, width }]`: the column widths set by the user or the host, in px, hidden columns included; a group label sets each of its columns. A width is never below the column's minimum (its label cut to a few characters, or its widest number or date) |
| `cellLayout` | `"no-wrap"`, `"wrap"` or `"truncate"`; the same as the `cell-layout` attribute, also before there is data |
| `state` | `{ columns, filters, sort, widths, cellLayout }`; setting it applies the keys that are given |
| `currentRecord` | The record shown in the record view: `{ row, values }`, `values` as shown |
| `currentRecordIndex` | Position of that record in the view (the record view's navigation state; changes with sorting and filtering) |

State set before the data arrives is kept and applied to the data when it arrives; until then the getters return it as it was set (`selectedColumns` is `null` when hide or show was called, and `state` has only the keys that were set).

New data with the same structure keeps the state: columns, filters, sort and column widths stay when the column labels (in order) and the index level names are the same, as when another year of the same table is loaded through `src`. The rows, dtypes and format options may differ. A filter is kept even when none of the new rows match it. New data with another structure resets the state. To start from scratch on data with the same structure, reset before the load:

```js
viewer.state = FlatbreadDataViewer.initialState
viewer.setAttribute("src", url)
```

To carry the state over to data with a partly different structure, keep it in the host (labels that no longer exist are warned and left out; this renders the table twice per load):

```js
let saved = null
viewer.addEventListener("state-changed", event => saved = event.detail.state)
viewer.addEventListener("data-changed", () => { if (saved) viewer.state = saved })
```

## Data Format

```json
{
    "columns": {
        "values": ["col1", "col2"],
        "names": ["Columns"],
        "dtypes": ["int", "float"],
        "formatOptions": [null, { "maximumFractionDigits": 1 }]
    },
    "index": {
        "values": ["row1", "row2"],
        "names": ["Index"],
        "dtypes": ["str"],
        "formatOptions": [null]
    },
    "values": [[1, 2.5], [3, 4.25]]
}
```

- A multi-index uses arrays as labels in `values` (`["A", "x"]`), with one name per level in `names`.
- `columns.dtypes` and `columns.formatOptions` have one entry per column; `index.dtypes` and `index.formatOptions` one per level.
- Dtypes with their own formatting and sorting: `int`, `float`, `date`, `datetime`; anything else is text. `formatOptions` are passed to `Intl.NumberFormat` or `Intl.DateTimeFormat`.
- Values can be lists and objects, nested too. They show as `[a, b]` and `{key: value}`, an empty list as `[]`; their items are not formatted. A column's `formatOptions.list.separator` overrides `list-separator`. Filters and sorting compare their text with `, ` as separator, whatever is shown.
- Only `values` is required; `names`, `dtypes` and `formatOptions` are optional.

## Filter Expressions

Each filter takes an expression. Parts separated by commas are alternatives: a row matches when any part matches.

| Part | Matches |
|---|---|
| `ams` | contains "ams" |
| `=amsterdam` | equals "amsterdam" |
| `ams*` | starts with "ams" |
| `*dam` | ends with "dam" |
| `*ams*` | contains "ams" |
| `null` | no value |
| `!null` | any value |
| `empty` | empty text or no value |
| `"Ams"`, `="Smith, J"` | quoted: the text literally, in exact case (contains, or equals with `=`) |

- Unquoted parts ignore case. Inside quotes, commas, `*` and the keywords are plain text; a quote inside is doubled (`"Say ""hi"""`).
- The ▾ button (or `Alt+Down`) opens the filter's popover. **Values** lists the values under the other filters, each with the number of rows that have it (left out in mostly-unique columns); ticked values are written as `="…"` parts. The control next to the search orders the list ascending, descending, or by how common the values are; with many values, this is how the most or least common ones come into view. **Expression** edits the whole expression and shows how each part is read, with the syntax at hand.
- A filter stays active when its column is hidden. The row count then shows how many such filters there are (`268 of 1000 rows (1 hidden filter)`); hover over it to see them.

## Keyboard Shortcuts

- `Ctrl+F` - Focus first filter
- `Ctrl+H` - Toggle filter row
- `Ctrl+R` - Toggle table/record view
- `Escape` - Clear all filters
- Arrow keys - Navigate between elements

On a sort button:

- Click, `Enter` or `Space` - Sort on this column or index level only: ascending, descending, off
- Shift+click, `Shift+Enter` or `Shift+Space` - Add this column as the next sort level, or change its direction in place; off removes it. With two or more levels, each button shows its position
- `Escape` - Remove this sort level

In a filter:

- `Alt+Down` - Open the filter popover
- `Escape` - Clear the filter

In the filter popover:

- `Tab` / `Shift+Tab` - Move between the tabs and the fields; focus stays in the popover
- `Left` / `Right` - Switch tabs (on the tabs)
- `Up` / `Down` - Move through the values (Values), or between the tabs, the field and the syntax
- `Space` - Tick or untick the highlighted value
- `Enter` - Close; on the order control, open its list (also `Down` / `Space`), then choose
- `Escape` - Close; in the value search, clear the search first; with the order list open, close that list first

## Browser Support

Modern browsers with ES6 module support and Custom Elements v1.

## Dependencies

None. Pure vanilla JavaScript.
