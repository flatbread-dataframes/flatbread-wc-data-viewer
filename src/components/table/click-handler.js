import { columnKey, levelKey } from "../../data/view.js"

export class ClickHandler {
    constructor(dataTable) {
        this.dataTable = dataTable
        this.handleClick = this.handleClick.bind(this)
        this.handleMouseDown = this.handleMouseDown.bind(this)
    }

    addEventListeners() {
        this.dataTable.shadowRoot.addEventListener("click", this.handleClick)
        this.dataTable.shadowRoot.addEventListener("mousedown", this.handleMouseDown)
    }

    removeEventListeners() {
        this.dataTable.shadowRoot.removeEventListener("click", this.handleClick)
        this.dataTable.shadowRoot.removeEventListener("mousedown", this.handleMouseDown)
    }

    handleClick(event) {
        // the click that ends a drag or a reset (ColumnResizer) is not a header click
        if (event.target.closest(".resize-handle")) return
        // a click on a sort button sorts; it is not a click on its header cell
        if (event.target.closest("sort-button")) return
        if (this.handleHideClick(event)) return

        if (event.target.closest(".filter-row, .spacer")) return

        if (event.shiftKey || this.isColumnModifier(event)) {
            return this.handleDataExtractionClick(event)
        }

        if (event.target.matches(".recordViewIcon button")) {
            return this.handleRecordViewClick(event)
        }

        return this.handleCellClick(event)
    }

    // A modified press on a cell starts a data extraction click, not a selection: without this,
    // Firefox selects the cell (Ctrl/Cmd+click) and every browser extends the text selection
    // (Shift+click). Cancelling the press also cancels its focus change, so focus moves here as a
    // plain press would move it: to the row, without scrolling (focusTbodyRow would scroll a partly
    // visible row into view; handleTbodyFocusIn sets the position), and from a header cell, which
    // has nothing focusable, to the viewer. Buttons, the filter row and spacers keep their native
    // press, as handleClick leaves them alone.
    handleMouseDown(event) {
        if (!event.shiftKey && !this.isColumnModifier(event)) return
        if (event.target.closest("button, sort-button, .filter-row, .spacer")) return
        const cell = event.target.closest("th, td")
        if (!cell) return

        event.preventDefault()
        const row = cell.closest("tbody tr[data-view-row]")
        const target = row ?? this.dataTable.dataViewer
        target.focus({ preventScroll: true })
    }

    // Ctrl, or Cmd on macOS (where Ctrl+click opens the context menu)
    isColumnModifier(event) {
        return event.ctrlKey || event.metaKey
    }

    handleHideClick(event) {
        const hideButton = event.target.closest(".hide-button")
        if (!hideButton) return false

        event.stopPropagation()

        // Through the viewer, which keeps the multi-selector in step. A group is its prefix tuple, located in the data
        const { dataViewer, view } = this.dataTable
        if (hideButton.dataset.hideType === "group") {
            const span = view.columns.spans[Number(hideButton.dataset.level)][Number(hideButton.dataset.group)]
            dataViewer.hideColumnsAt(dataViewer.data.columns.locate(span.value))
        } else {
            dataViewer.hideColumnsAt([view.columns.sourceIlocs[Number(hideButton.dataset.col)]])
        }

        return true
    }

    handleDataExtractionClick(event) {
        const target = this.extractionTarget(event.target, this.modifiersOf(event))
        if (target?.kind === "row") this.dispatchRowData(target.viewRow)
        if (target?.kind === "level") this.dispatchIndexColumnData(target.level)
        if (target?.kind === "column") this.dispatchColumnData(target.viewCol)
    }

    // The modifiers of a data extraction click: Shift for a row, Ctrl/Cmd for a column
    modifiersOf(event) {
        return { row: event.shiftKey, column: this.isColumnModifier(event) }
    }

    // What a click on element with these modifiers sends: { kind: "row", viewRow },
    // { kind: "level", level } or { kind: "column", viewCol }; null for nothing.
    // Also read by ExtractionHighlight, so the highlight shows what the click sends.
    // The controls handleClick leaves to themselves send nothing.
    extractionTarget(element, { row, column }) {
        if (element.closest(".resize-handle, sort-button, .hide-button, .filter-row, .spacer")) return null
        const cell = element.closest("th, td")
        if (!cell) return null

        const tr = cell.closest("tr")
        const isInBody = tr.closest("tbody") !== null

        if (row && isInBody) return { kind: "row", viewRow: Number(tr.dataset.viewRow) }
        if (!column) return null

        if (isInBody && cell.tagName === "TH") {
            const level = parseInt(cell.dataset.level)
            if (!isNaN(level)) return { kind: "level", level }
        }

        const viewCol = this.getColumnIndex(cell)
        return viewCol === -1 ? null : { kind: "column", viewCol }
    }

    handleRecordViewClick(event) {
        event.stopPropagation()
        const viewRowIndex = parseInt(event.target.closest("th").dataset.viewRow)
        // The record view opens on the focused row; a click does not focus the button in every browser
        this.dataTable.focusTbodyRow(viewRowIndex)

        this.dataTable.dispatchEvent(new CustomEvent("enter-record-view", {
            detail: { viewRowIndex },
            bubbles: true,
            composed: true
        }))
    }

    handleCellClick(event) {
        const cell = event.target.closest("th, td")
        if (!cell) return

        const detail = this.cellDetail(cell)
        if (!detail) return

        this.dataTable.dispatchEvent(new CustomEvent("cell-click", {
            detail,
            bubbles: true,
            composed: true
        }))
    }

    // MARK: cell detail
    // The public detail of a cell: labels and source positions, never view positions (see the readme).
    // null for cells that report nothing (record view icons, empty header cells).
    cellDetail(cell) {
        const section = cell.closest("thead, tbody")?.tagName
        if (section === "THEAD") return this.headerCellDetail(cell)
        if (section === "TBODY") return this.bodyCellDetail(cell)
        return null
    }

    headerCellDetail(cell) {
        if (cell.matches(".columnLevelNameLabel")) return this.columnNameDetail(cell)
        if (cell.matches(".indexLevelNameLabel")) return this.indexNameDetail(cell)
        if (cell.dataset.group !== undefined) return this.columnGroupDetail(cell)
        if (cell.dataset.col !== undefined) return this.columnLabelDetail(cell)
        return null
    }

    bodyCellDetail(cell) {
        if (cell.tagName === "TD") return this.valueDetail(cell)
        if (cell.matches(".recordViewIcon") || cell.dataset.level === undefined) return null
        return cell.dataset.group !== undefined ? this.indexGroupDetail(cell) : this.indexDetail(cell)
    }

    valueDetail(cell) {
        const view = this.dataTable.view
        const viewRow = Number(cell.closest("tr").dataset.viewRow)
        const viewCol = Number(cell.dataset.col)
        return {
            source: "values",
            value: view.valuesSlice(viewRow, viewRow + 1)[0][viewCol],
            text: cell.textContent,
            row: view.index.entry(viewRow),
            column: view.columns.entry(viewCol),
        }
    }

    indexDetail(cell) {
        const index = this.dataTable.view.index
        const level = Number(cell.dataset.level)
        const row = index.entry(Number(cell.closest("tr").dataset.viewRow))
        return {
            source: "index",
            value: index.isMultiIndex ? row.loc[level] : row.loc,
            text: cell.textContent,
            row,
            level: index.levelEntry(level),
        }
    }

    // A group cell stands for its group: the prefix tuple, and no iloc, as a group's rows need not be adjacent in the data
    indexGroupDetail(cell) {
        const index = this.dataTable.view.index
        const level = Number(cell.dataset.level)
        const span = index.spans[level][Number(cell.dataset.group)]
        return {
            source: "index",
            value: span.value[level],
            text: cell.textContent,
            row: { loc: span.value },
            level: index.levelEntry(level),
        }
    }

    columnLabelDetail(cell) {
        const columns = this.dataTable.view.columns
        const column = columns.entry(Number(cell.dataset.col))
        return {
            source: "column",
            value: columns.isMultiIndex ? column.loc.at(-1) : column.loc,
            text: this.getHeaderLabel(cell),
            column,
        }
    }

    // As indexGroupDetail: the prefix tuple, no iloc
    columnGroupDetail(cell) {
        const columns = this.dataTable.view.columns
        const level = Number(cell.dataset.level)
        const span = columns.spans[level][Number(cell.dataset.group)]
        return {
            source: "column",
            value: span.value[level],
            text: this.getHeaderLabel(cell),
            column: { loc: span.value },
            level: columns.levelEntry(level),
        }
    }

    // The name cell of a column group row carries its row's level; the one in the columns row is the last level
    columnNameDetail(cell) {
        const columns = this.dataTable.view.columns
        const { level } = cell.closest("tr").dataset
        const entry = columns.levelEntry(level === undefined ? columns.nlevels - 1 : Number(level))
        return { source: "column-name", value: entry.loc, text: cell.textContent.trim(), level: entry }
    }

    indexNameDetail(cell) {
        const entry = this.dataTable.view.index.levelEntry(Number(cell.dataset.level))
        return { source: "index-name", value: entry.loc, text: this.getHeaderLabel(cell), level: entry }
    }

    // The label of a header cell, without the sort and hide buttons
    getHeaderLabel(cell) {
        return cell.querySelector(".label")?.textContent ?? cell.textContent.trim()
    }

    // MARK: data extraction
    // The cells as shown (hidden columns and filtered rows are left out), each with its identity
    dispatchRowData(viewRow) {
        const view = this.dataTable.view
        const values = view.valuesSlice(viewRow, viewRow + 1)[0]
        const rowData = {
            row: view.index.entry(viewRow),
            columns: view.columns.entries(),
            values,
            texts: this.formatValues(values, i => view.columns.attrs[i]),
        }

        this.dataTable.dispatchEvent(new CustomEvent("row-data", {
            detail: rowData,
            bubbles: true,
            composed: true
        }))
    }

    dispatchIndexColumnData(level) {
        const view = this.dataTable.view
        const valueAt = view.valueGetter(levelKey(level))
        const attrs = view.index.attrs[level]
        const values = view.index.sourceIlocs.map(valueAt)
        const indexData = {
            level: view.index.levelEntry(level),
            dtype: attrs?.dtype ?? null,
            rows: view.index.entries(),
            values,
            texts: this.formatValues(values, () => attrs),
        }

        this.dataTable.dispatchEvent(new CustomEvent("column-data", {
            detail: indexData,
            bubbles: true,
            composed: true
        }))
    }

    // Reads the column through the data rather than building every row of the view (view.values)
    dispatchColumnData(viewCol) {
        const view = this.dataTable.view
        const column = view.columns.entry(viewCol)
        const valueAt = view.valueGetter(columnKey(column.iloc))
        const attrs = view.columns.attrs[viewCol]
        const values = view.index.sourceIlocs.map(valueAt)
        const columnData = {
            column,
            dtype: attrs?.dtype ?? null,
            rows: view.index.entries(),
            values,
            texts: this.formatValues(values, () => attrs),
        }

        this.dataTable.dispatchEvent(new CustomEvent("column-data", {
            detail: columnData,
            bubbles: true,
            composed: true
        }))
    }

    // The values as shown: formatted as the table formats them (see TableBuilder.buildCell)
    formatValues(values, attrsAt) {
        const { formatter } = this.dataTable.dataViewer
        return values.map((value, i) => {
            const { dtype, formatOptions } = attrsAt(i) ?? {}
            return String(formatter.formatValue(value, dtype, formatOptions))
        })
    }

    // View iloc of a column header, filter or value cell; -1 for other cells
    getColumnIndex(cell) {
        return cell.dataset.col === undefined ? -1 : Number(cell.dataset.col)
    }
}
