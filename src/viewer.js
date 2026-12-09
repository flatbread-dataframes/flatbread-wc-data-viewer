import { Data } from "./data/data.js"
import { View } from "./data/view.js"
import { Formatter } from "./build/formatter.js"
import { ColumnWidths } from "./build/column-widths.js"
import { EventCoordinator } from "./managers/event-coordinator.js"
import { NavigationController } from "./managers/navigation-controller.js"
import "./components/record/data-record.js"
import "./components/table/data-table.js"
import "./components/control-panel.js"
import "./components/filter-combo.js"
import "./components/sort-button.js"
import "./vendor/wc-multi-selector.js"

// The height is set per viewer, in its own sheet (see updateHeight)
const viewerSheet = new CSSStyleSheet()
viewerSheet.replaceSync(`
    :root {
        box-sizing: border-box;
    }
    :host {
        --dv-bg: var(--background-color, white);
        --dv-hover: color-mix(in srgb, var(--dv-bg) 90%, currentColor 5%);
        --dv-border: var(--border-color, color-mix(in srgb, var(--dv-bg) 90%, currentColor 70%));
        --focus-color: color-mix(in srgb, var(--dv-bg) 90%, currentColor 50%);
        --dv-extract: color-mix(in srgb, var(--extract-color, Highlight) 30%, var(--dv-bg));

        display: grid;
        grid-template-areas:
            "control-panel"
            "view";
        grid-template-rows: auto 1fr;

        outline: none;
    }

    control-panel {
        grid-area: control-panel;
    }

    data-table,
    data-record {
        grid-area: view;
        overflow-y: auto;
        scrollbar-gutter: stable;
    }

    :host([view="record"]) data-table {
        visibility: hidden;
    }
    :host([view="record"]) data-record {
        display: block;
    }
    :host([view="table"]) data-table {
        visibility: visible;
    }
    :host([view="table"]) data-record {
        display: none;
    }
`)

// Before there is data, targets cannot be resolved: equal when they name the same column or level the same way
const sameTarget = (a, b) => ["column", "level", "ilevel"].some(name =>
    name in a && name in b && JSON.stringify(a[name]) === JSON.stringify(b[name]))

export class FlatbreadDataViewer extends HTMLElement {
    static get observedAttributes() {
        return [
            "view", "src", "locale", "na-rep", "list-separator", "height",
            "hide-group-borders", "hide-row-borders",
            "hide-thead-border", "hide-index-border",
            "hide-filter-row", "cell-layout",
        ]
    }

    static get defaults() {
        return {
            locale: "default",
            naRep: "-",
            listSeparator: ", ",
            overscan: 20,
            height: "600px",
            cellLayout: "no-wrap",
            styling: {
                groupBorders: true,
                rowBorders: true,
                hoverEffect: true,
                theadBorder: true,
                indexBorder: true,
                hideFilters: false,
            }
        }
    }

    // No column selection, filters, sort or user widths; a new object each time, so a host cannot change a
    // shared default. Without cellLayout: a display preference, kept when a host resets to this state
    static get initialState() {
        return { columns: null, filters: [], sort: [], widths: [] }
    }

    constructor() {
        super()
        this.attachShadow({ mode: "open" })
        this.options = { ...FlatbreadDataViewer.defaults }
        this._heightSheet = new CSSStyleSheet()
        this.shadowRoot.adoptedStyleSheets = [viewerSheet, this._heightSheet]
        this.updateHeight()

        this._data = new Data()
        // State set through the API before there is data, as the host passed it; applied to the first view
        this._pending = {}
        // User column widths in px by column label (as JSON, the key of Axis.lookup); kept when the
        // view and the column widths are rebuilt, so they survive locale and na-rep changes
        this._userWidths = new Map()
        // What a change of the cell-layout attribute reports in state-changed; null: the caller reports it
        this._layoutSource = "api"
        this._eventCoordinator = new EventCoordinator(this)
        this._navigationController = new NavigationController(this)
        this._formatter = new Formatter(this.options)

        // Bound here, not in addEventListeners: data can change while the viewer is detached
        this.handleDataInvalidate = this.handleDataInvalidate.bind(this)
        this._data.addEventListener("data-changed", this.handleDataInvalidate)
    }

    // MARK: setup
    connectedCallback() {
        // set default mode if not provided
        if (!this.hasAttribute("view")) {
            this.setAttribute("view", "table")
        }

        this.setAttribute("tabindex", "0")

        // initialize internal state
        this._viewMode = this.getAttribute("view") === "record" ? "record" : "table"

        // setup
        this.addEventListeners()
        // data set while detached has not been rendered yet
        if (this._renderNeeded) this.render()
    }

    // The view and the column widths are snapshots of the data; whether connected or not.
    // Whether the state is kept is decided when the next view is built (get view)
    handleDataInvalidate() {
        this._viewNeedsUpdate = true
        this._renderNeeded = true
        this.invalidateColumnWidths()
    }

    disconnectedCallback() {
        this.removeEventListeners()
    }

    addEventListeners() {
        this._eventCoordinator.addEventListeners()
        this._navigationController.addEventListeners()
    }

    removeEventListeners() {
        this._eventCoordinator.removeEventListeners()
        this._navigationController.removeEventListeners()
    }

    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue) return

        // Handle special cases first
        switch (name) {
            case "view":
                this._viewMode = newValue === "record" ? "record" : "table"
                if (this.isConnected && this._data.hasColumns) {
                    // The record view opens on the focused row, whatever switched the view (Enter, Ctrl+R,
                    // the record view icon or the host)
                    if (this._viewMode === "record") this.dataRecord.recordIndex = this.dataTable.tbodyPosition
                    // Focus moves along only when it was in the viewer: not when the default view is set on
                    // connect, nor when a host switches the view while the user is elsewhere
                    const hadFocus = this.matches(":focus-within")
                    this.render()
                    if (hadFocus) this._viewMode === "record" ? this.dataRecord.focus() : this.focusTable()
                }
                return
            // Also called for an src in the markup, before connectedCallback: the only place that loads.
            // Removing src keeps the data and cancels a load that is still running
            case "src":
                newValue ? this.loadDataFromSrc(newValue) : this._loadController?.abort()
                return
            case "height":
                this.options.height = newValue ?? FlatbreadDataViewer.defaults.height
                this.updateHeight()
                return
            // The one path for the cell layout: the host's attribute, the popover and state (setCellLayout)
            case "cell-layout": {
                const previous = this.options.cellLayout
                // anything else, including no attribute, is no-wrap
                this.options.cellLayout = ["wrap", "truncate"].includes(newValue) ? newValue : "no-wrap"
                this.dataTable?.updateCellLayout()
                this.controlPanel?.updateCellLayout()
                if (this.options.cellLayout !== previous && this._layoutSource && this.data.hasColumns) {
                    this.notifyStateChanged(this._layoutSource)
                }
                return
            }
        }

        // Styling-only attributes - update stylesheet
        const stylingAttributes = [
            "hide-group-borders",
            "hide-row-borders",
            "hide-index-border",
            "hide-thead-border",
            "hide-filter-row",
        ]
        if (stylingAttributes.includes(name)) {
            switch (name) {
                case "hide-group-borders":
                    this.options.styling.groupBorders = newValue === null
                    break
                case "hide-row-borders":
                    this.options.styling.rowBorders = newValue === null
                    break
                case "hide-index-border":
                    this.options.styling.indexBorder = newValue === null
                    break
                case "hide-thead-border":
                    this.options.styling.theadBorder = newValue === null
                    break
                case "hide-filter-row":
                    this.options.styling.hideFilters = newValue !== null
                    break
            }
            this.updateStylesheet()
            return
        }

        // Attributes that require full render
        switch (name) {
            case "locale":
                this.options.locale = newValue ?? FlatbreadDataViewer.defaults.locale
                this._formatter = new Formatter(this.options)
                // without data there is no view to update; the first view takes the locale from the options
                if (this.data.hasColumns) this.view.locale = this.options.locale
                this.invalidateColumnWidths()
                break
            case "na-rep":
                this.options.naRep = newValue ?? FlatbreadDataViewer.defaults.naRep
                this.invalidateColumnWidths()
                break
            case "list-separator":
                this.options.listSeparator = newValue ?? FlatbreadDataViewer.defaults.listSeparator
                this.invalidateColumnWidths()
                break
        }
        this.render()
    }

    async loadDataFromSrc(src) {
        // a load that is still running is replaced
        this._loadController?.abort()
        const controller = this._loadController = new AbortController()
        try {
            const response = await fetch(src, { signal: controller.signal })
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`)
            const rawData = await response.json()
            this.data = rawData // This should trigger handleDataChange
        } catch (error) {
            if (controller.signal.aborted) return
            console.error("Failed to fetch data:", error)
            this.showErrorMessage("Failed to load data")
        }
    }

    // MARK: get/set
    get data() {
        return this._data
    }

    set data(value) {
        this._data.setData(value)
    }

    // Applying the pending state here covers every order of setting state, data and connecting the element.
    // New data with the structure of the last view keeps its state; other data starts from the pending state
    get view() {
        if (!this._view || this._viewNeedsUpdate) {
            const previous = this._view
            const structure = this.structureOf(this.data)
            this._view = new View(this.data, { locale: this.options.locale })
            this._viewNeedsUpdate = false
            if (previous && structure === this._structure) {
                this.carryState(previous)
            } else {
                this._userWidths.clear()
                if (this.data.hasColumns) this.applyPendingState()
            }
            this._structure = structure
        }
        return this._view
    }

    // What the state depends on: the column labels (in order) and the index level names; not the rows,
    // dtypes or format options. Unnamed levels count by position
    structureOf(data) {
        const { columns, index } = data
        const levels = index.ilevels.map(level => index.names?.[level] ?? null)
        return JSON.stringify([columns.values, levels])
    }

    get viewMode() {
        return this._viewMode
    }

    get formatter() {
        return this._formatter
    }

    // Built on first use; formats the full dataset, so kept until data, locale, naRep or listSeparator change
    get columnWidths() {
        return this._columnWidths ??= new ColumnWidths(this.data, this.formatter)
    }

    invalidateColumnWidths() {
        this._columnWidths = null
    }

    get navigationController() {
        return this._navigationController
    }

    get controlPanel() {
        return this.shadowRoot.querySelector("control-panel")
    }

    get dataTable() {
        return this.shadowRoot.querySelector("data-table")
    }

    // User widths of the visible columns, for the layout popover's reset button
    get userColumnWidthCount() {
        return this.dataTable?.userWidthCount ?? 0
    }

    get dataRecord() {
        return this.shadowRoot.querySelector("data-record")
    }

    get currentRecordIndex() {
        const dataRecord = this.shadowRoot.querySelector("data-record")
        return dataRecord ? dataRecord.recordIndex : 0
    }

    get currentRecord() {
        const dataRecord = this.shadowRoot.querySelector("data-record")
        return dataRecord ? dataRecord.currentRecord : null
    }

    // MARK: user widths
    // By source iloc of a data column, stored by its label: a repeated label shares one width
    userWidthOf(col) {
        return this._userWidths.get(this.userWidthKey(col))
    }

    setUserWidth(col, width) {
        this._userWidths.set(this.userWidthKey(col), width)
    }

    // Returns whether there was a user width
    deleteUserWidth(col) {
        return this._userWidths.delete(this.userWidthKey(col))
    }

    // All columns, also hidden ones; returns whether there were user widths
    clearUserWidths() {
        const had = this._userWidths.size > 0
        this._userWidths.clear()
        return had
    }

    userWidthKey(col) {
        return JSON.stringify(this.data.columns.values[col])
    }

    // MARK: api
    // Filters, sort, columns and widths by label (see the readme). Before there is data, the state is kept as
    // given and applied to the first data; the getters return it until then. The cell layout needs no data.
    get filters() {
        if (!this.data.hasColumns) return this._pending.filters ?? []
        return [...this.view.filters].map(([key, expression]) => ({ ...this.view.targetOf(key), expression }))
    }

    set filters(filters) {
        this.state = { filters }
    }

    // target: { column: label }, { level: name } or { ilevel: n }; a blank expression removes the filter.
    // With data the target is resolved, so { level: "id" } and { ilevel: 0 } are the same filter
    setFilter(target, expression) {
        if (!this.data.hasColumns) {
            const others = (this._pending.filters ?? []).filter(filter => !sameTarget(filter, target))
            this._pending.filters = expression.trim() ? [...others, { ...target, expression }] : others
            return
        }
        const key = this.keyOf(target)
        if (!key) return
        this.view.setFilter(key, expression)
        this.commitState({ rows: true })
    }

    clearFilters() {
        this.filters = []
    }

    // [{ column | level | ilevel, direction: "asc" | "desc" }], the first level decides first; [] for no sort
    get sort() {
        if (!this.data.hasColumns) return this._pending.sort ?? []
        return this.view.sort.map(({ key, direction }) => ({ ...this.view.targetOf(key), direction }))
    }

    set sort(sort) {
        this.state = { sort }
    }

    // Labels of the visible columns, in data order. null before there is data, unless a selection was set
    get selectedColumns() {
        if (!this.data.hasColumns) {
            return this._pending.columnChanges?.length ? null : this._pending.columns ?? null
        }
        return [...this.view.columns.values]
    }

    // Labels; on a multi-index a shorter tuple is a group. A repeated label selects every match. null: all columns
    set selectedColumns(columns) {
        this.state = { columns }
    }

    hideColumns(columns) {
        this.changeColumns({ hide: columns })
    }

    // [{ column: label, width }]: user widths in px of the columns in the data, hidden ones too, in data order.
    // A repeated label has one width, listed once
    get widths() {
        if (!this.data.hasColumns) return this._pending.widths ?? []
        const { columns } = this.data
        const widths = new Map()
        for (const col of columns.ilocs) {
            const width = this.userWidthOf(col)
            if (width !== undefined) widths.set(this.userWidthKey(col), { column: columns.values[col], width })
        }
        return [...widths.values()]
    }

    // Replaces all user widths; a group label sets each of its columns. [] gives every column its automatic width
    set widths(widths) {
        this.state = { widths }
    }

    get cellLayout() {
        return this.options.cellLayout
    }

    // "no-wrap" | "wrap" | "truncate"
    set cellLayout(cellLayout) {
        this.state = { cellLayout }
    }

    // Writes the attribute; source: what state-changed reports (null: the caller reports it)
    setCellLayout(cellLayout, source = "api") {
        this._layoutSource = source
        this.setAttribute("cell-layout", cellLayout)
        this._layoutSource = "api"
    }

    showColumns(columns) {
        this.changeColumns({ show: columns })
    }

    // { columns, filters, sort, widths, cellLayout }: plain data, so a quick selection or a saved setting is a
    // (partial) state. Keys left out are kept; one update, one render and one state-changed for the whole set.
    get state() {
        const { cellLayout } = this
        if (!this.data.hasColumns) {
            const { columnChanges, ...pending } = this._pending
            return { ...pending, cellLayout }
        }
        return { columns: this.selectedColumns, filters: this.filters, sort: this.sort, widths: this.widths, cellLayout }
    }

    set state(state) {
        // checked before data too, so the getters always return a list
        if (state.sort !== undefined && !Array.isArray(state.sort)) {
            console.warn("flatbread-data-viewer: sort must be a list of { column | level | ilevel, direction }", state.sort)
            const { sort, ...rest } = state
            state = rest
        }
        const { columns, filters, sort, widths, cellLayout } = state
        if (cellLayout !== undefined) this.setCellLayout(cellLayout, null)
        if (!this.data.hasColumns) {
            if (columns !== undefined) this._pending = { ...this._pending, columns, columnChanges: [] }
            if (filters !== undefined) this._pending.filters = filters
            if (sort !== undefined) this._pending.sort = sort
            if (widths !== undefined) this._pending.widths = widths
            return
        }
        this.applyState(state)
        this.commitState({
            columns: columns !== undefined,
            rows: filters !== undefined || sort !== undefined,
            widths: widths !== undefined,
        })
    }

    changeColumns(change) {
        if (!this.data.hasColumns) {
            this._pending.columnChanges = [...this._pending.columnChanges ?? [], change]
            return
        }
        this.applyState({ columnChanges: [change] })
        this.commitState({ columns: true })
    }

    applyPendingState() {
        const pending = this._pending
        this._pending = {}
        this.applyState(pending)
    }

    // Same structure, so the keys of the previous view are valid for the new data as they are
    carryState(previous) {
        this.selectColumns(previous.columns.sourceIlocs)
        this.view.setState({ filters: previous.filters, sort: previous.sort })
    }

    // Resolves labels and writes the state into the view and the user widths, without rendering.
    // Unknown labels are warned and left out
    applyState({ columns, columnChanges = [], filters, sort, widths }) {
        if (columns !== undefined || columnChanges.length) {
            let ilocs = columns === undefined ? this.view.columns.sourceIlocs
                : columns === null ? this.data.columns.ilocs
                : this.locateColumns(columns)
            for (const { hide, show } of columnChanges) {
                if (hide) {
                    const hidden = new Set(this.locateColumns(hide))
                    ilocs = ilocs.filter(iloc => !hidden.has(iloc))
                }
                if (show) ilocs = [...ilocs, ...this.locateColumns(show)]
            }
            this.selectColumns(ilocs)
        }
        if (filters !== undefined || sort !== undefined) {
            this.view.setState({
                filters: filters && new Map(filters.flatMap(({ expression, ...target }) => {
                    const key = this.keyOf(target)
                    return key ? [[key, expression]] : []
                })),
                sort: sort === undefined ? undefined : this.sortFor(sort),
            })
        }
        if (widths !== undefined) {
            this.clearUserWidths()
            for (const { column, width } of widths) {
                if (!(Number.isFinite(width) && width > 0)) {
                    console.warn("flatbread-data-viewer: a width must be a positive number of px", { column, width })
                    continue
                }
                for (const col of this.locateColumns([column])) this.setUserWidth(col, width)
            }
        }
    }

    // Renders what changed: a column change rebuilds the table (widths included), a filter or sort change the
    // rows, a width change the column widths. The cell layout renders itself (attributeChangedCallback).
    // source: "api" for the setters, "user" for changes from the table and the control panel
    commitState({ columns = false, rows = false, widths = false }, source = "api") {
        if (columns) {
            this.dataTable?.render()
            this.updateDataRecord()
            this.updateControlPanel()
        } else {
            if (widths) this.dataTable?.commitColumnWidths()
            if (rows) this.updateRows()
        }
        if (columns || widths) this.controlPanel?.updateResetWidths()
        this.notifyStateChanged(source)
    }

    // After the render, so a listener that sets the state again does not run inside it
    notifyStateChanged(source) {
        this.dispatchEvent(new CustomEvent("state-changed", { detail: { state: this.state, source } }))
    }

    // Source ilocs of labels, every match; unknown labels are warned
    locateColumns(columns) {
        return columns.flatMap(label => {
            const ilocs = this.data.columns.locate(label)
            if (!ilocs.length) console.warn("flatbread-data-viewer: unknown column", label)
            return ilocs
        })
    }

    // Key of a filter or sort target; unknown targets are warned, a repeated column label uses the first match
    keyOf(target) {
        const key = this.view.keyOf(target)
        if (key === null) {
            console.warn("flatbread-data-viewer: unknown target (or a repeated level name)", target)
        } else if ("column" in target && this.data.columns.locate(target.column).length > 1) {
            console.warn("flatbread-data-viewer: repeated column label, using the first", target.column)
        }
        return key
    }

    // Keys of a sort list. A level with a bad direction, an unknown target or a key that is already in the
    // list ({ level } and { ilevel } of one level too) is warned and left out; the rest is applied
    sortFor(sort) {
        const levels = []
        for (const level of sort) {
            const { direction, ...target } = level
            if (direction !== "asc" && direction !== "desc") {
                console.warn("flatbread-data-viewer: sort direction must be \"asc\" or \"desc\"", level)
                continue
            }
            const key = this.keyOf(target)
            if (!key) continue
            if (levels.some(other => other.key === key)) {
                console.warn("flatbread-data-viewer: sorted twice, using the first", level)
                continue
            }
            levels.push({ key, direction })
        }
        return levels
    }

    // MARK: render
    render() {
        if (!this.shadowRoot.querySelector("control-panel")) {
            this.shadowRoot.innerHTML = `
                <control-panel></control-panel>
                <data-table></data-table>
                <data-record></data-record>
            `
        }
        if (this.data.hasColumns) {
            this._renderNeeded = false
            this.updateDataTable()
            this.updateDataRecord()
            this.updateControlPanel()
        }
    }

    updateDataTable() {
        if (this.dataTable) {
            this.dataTable.dataViewer = this
        }
    }

    // The container resizes; the table follows through its ResizeObserver
    updateHeight() {
        this._heightSheet.replaceSync(`:host { height: ${this.options.height}; }`)
    }

    updateStylesheet() {
        if (this.dataTable && this.dataTable._stylesheet) {
            this.dataTable._stylesheet.updateComposedStyles()
        }
    }

    updateDataRecord() {
        const dataRecord = this.shadowRoot.querySelector("data-record")
        if (dataRecord) {
            dataRecord.dataViewer = this
            dataRecord.render()
        }
    }

    updateControlPanel() {
        if (!this.data.hasColumns) return

        const columnTree = this.buildColumnTree()
        this.controlPanel.dataViewer = this
        this.controlPanel.columnData = columnTree
        this.controlPanel.selectedColumns = this.view.columns.sourceIlocs
        this.updateControlPanelStatus()
    }

    // MARK: @rows
    // After a change of the filters or the sort in the view; the record view renders only when shown
    updateRows() {
        this.dataTable?.updateRows()
        this.updateDataRecord()
        this.updateControlPanelStatus()
    }

    // MARK: @column
    // The multi-selector's own change: it shows the new selection already, so only the status is updated
    applyColumnSelection(ilocs) {
        this.selectColumns(ilocs)
        this.dataTable?.render()
        this.updateDataRecord()
        this.updateControlPanelStatus()
        this.notifyStateChanged("user")
    }

    // Header ✕: by source iloc, so of two columns with the same label only the clicked one is hidden
    hideColumnsAt(ilocs) {
        const hidden = new Set(ilocs)
        this.selectColumns(this.view.columns.sourceIlocs.filter(iloc => !hidden.has(iloc)))
        this.commitState({ columns: true }, "user")
    }

    // Source ilocs, in any order and with repeats; an empty selection shows only the index
    selectColumns(ilocs) {
        const selected = [...new Set(ilocs)].sort((a, b) => a - b)
        this.view.filterColumns(selected.length === this.data.columns.length ? null : selected)
    }

    // Structure only: the selection is set separately (updateControlPanel), so the tree changes only with the columns
    buildColumnTree() {
        if (!this.data.columns.isMultiIndex) {
            return this.buildFlatColumnTree()
        }
        return this.buildLevel(0, 0, this.data.columns.length)
    }

    buildFlatColumnTree() {
        return this.data.columns.values.map((value, iloc) => ({
            label: value,
            value: iloc,
            children: [],
        }))
    }

    buildLevel(level, start, end) {
        if (level === this.data.columns.nlevels - 1) {
            // leaf level: create actual column nodes
            const result = []
            for (let iloc = start; iloc < end; iloc++) {
                const columnValue = this.data.columns.values[iloc]
                const label = Array.isArray(columnValue) ? columnValue[level] : columnValue
                result.push({
                    label: label,
                    value: iloc,
                    children: []
                })
            }
            return result
        }

        // intermediate level: group by spans
        const result = []
        const spans = this.data.columns.spans[level]

        for (const span of spans) {
            const spanEnd = span.iloc + span.count
            if (spanEnd <= start || span.iloc >= end) continue

            const spanStart = Math.max(span.iloc, start)
            const clampedEnd = Math.min(spanEnd, end)

            const children = this.buildLevel(level + 1, spanStart, clampedEnd)

            result.push({
                value: span.value[level],
                children: children
            })
        }

        return result
    }

    updateControlPanelStatus() {
        const controlPanel = this.shadowRoot.querySelector("control-panel")
        if (controlPanel) {
            controlPanel.viewInfo = {
                visibleRows: this.view.length,
                totalRows: this.data.index.length,
                visibleColumns: this.view.columns.length,
                totalColumns: this.data.columns.length,
                hiddenFilters: [...this.view.hiddenFilters].map(([key, expression]) =>
                    ({ column: this.view.targetOf(key).column, expression })),
            }
            controlPanel.updateClearButtonState(this.view.hasFilters)
        }
    }

    // MARK: @keyboard
    toggleViewMode() {
        const newView = this._viewMode === "table" ? "record" : "table"
        if (newView === "record" && this.view.length === 0) return
        this.setAttribute("view", newView)
    }

    // Focuses the row of the record shown last, so the table continues where the record view left off
    focusTable() {
        if (this.view.length) {
            this.dataTable.focusTbodyRow(this.dataRecord.recordIndex)
        } else {
            this.focus()
        }
    }

    focusFirstFilter() {
        if (this.dataTable && this._viewMode === "table") {
            const firstFilter = this.dataTable.shadowRoot.querySelector(".columnFilter filter-combo")
            if (firstFilter) {
                firstFilter.focus()
            }
        }
    }

    // MARK: @error
    showErrorMessage(message) {
        this.shadowRoot.innerHTML = `<p style="color: red;">${message}</p>`
    }
}


window.customElements.define('flatbread-data-viewer', FlatbreadDataViewer)
