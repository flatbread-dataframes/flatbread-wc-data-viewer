import { createComparator, sortComparator } from "./compare.js"
import { createPredicate } from "./filter.js"

// Keys of filters and sort: data ilocs and index levels, so hiding columns does not move them
export const columnKey = iloc => `col:${iloc}`
export const levelKey = level => `level:${level}`

// A sort is a list of levels [{ key, direction }]; copied in and out, so no caller shares its entries
const copySort = sort => sort.map(({ key, direction }) => ({ key, direction }))

const parseKey = key => {
    const [axis, n] = key.split(":")
    return [axis, Number(n)]
}

export class View {
    constructor(data, { locale = "default" } = {}) {
        this.data = data
        this._locale = locale
        this._filters = new Map()   // key → expression
        this._sort = []             // [{ key, direction }], the first level decides first

        // Source ilocs of the visible rows, in view order; written only by update()
        this._visibleIndices = data.index.ilocs
        this._visibleColumnIndices = null
        this._viewIndex = null
        this._viewColumns = null
    }

    // The view's axes: their sourceIlocs map view positions to positions in the data
    get columns() {
        if (this._visibleColumnIndices === null) return this.data.columns
        return this._viewColumns ??= this.data.columns.take(this._visibleColumnIndices)
    }

    get index() {
        return this._viewIndex ??= this.data.index.take(this._visibleIndices)
    }

    get groupingLevels() {
        return this.index.groupingLevels
    }

    // All rows of the view: builds a new array on every access, so prefer valuesSlice for a part
    get values() {
        return this.valuesSlice(0, this.length)
    }

    // View rows [start, end), restricted to the visible columns
    valuesSlice(start, end) {
        const rows = this._visibleIndices.slice(start, end).map(i => this.data.values[i])
        if (this._visibleColumnIndices === null) return rows
        return rows.map(row => this._visibleColumnIndices.map(col => row[col]))
    }

    // Column selection, as source ilocs (null: all columns); does not change which rows are visible
    filterColumns(columnIndices) {
        this._visibleColumnIndices = columnIndices
        this.invalidateCache()
        return this
    }

    // MARK: filters and sort
    get locale() {
        return this._locale
    }

    // The sort order depends on the locale
    set locale(value) {
        this._locale = value
        if (this._sort.length) this.update()
    }

    get hasFilters() {
        return this._filters.size > 0
    }

    // key → expression; a copy
    get filters() {
        return new Map(this._filters)
    }

    // Filters on columns that are not shown (key → expression); index levels are always shown
    get hiddenFilters() {
        const shown = new Set(this.columns.sourceIlocs)
        return new Map([...this._filters].filter(([key]) => {
            const [axis, n] = parseKey(key)
            return axis === "col" && !shown.has(n)
        }))
    }

    filterFor(key) {
        return this._filters.get(key) ?? ""
    }

    setFilter(key, expression) {
        if (expression.trim()) this._filters.set(key, expression)
        else this._filters.delete(key)
        this.update()
    }

    clearFilters() {
        this._filters.clear()
        this.update()
    }

    // [{ key, direction }]; a copy, [] for no sort
    get sort() {
        return copySort(this._sort)
    }

    set sort(sort) {
        this._sort = copySort(sort)
        this.update()
    }

    // A sort button: plain replaces the sort with this key; multi changes only this key's level, in place,
    // removed on "none", appended when it is new. direction: "asc", "desc" or "none"
    changeSort(key, direction, multi = false) {
        const level = direction === "none" ? [] : [{ key, direction }]
        const at = this._sort.findIndex(sort => sort.key === key)
        if (!multi) this.sort = level
        else if (at === -1) this.sort = [...this._sort, ...level]
        else this.sort = this._sort.toSpliced(at, 1, ...level)
    }

    sortStateFor(key) {
        return this._sort.find(sort => sort.key === key)?.direction ?? "none"
    }

    // 1-based position of the key's level in the sort; 0 when the key is not sorted
    sortPriorityFor(key) {
        return this._sort.findIndex(sort => sort.key === key) + 1
    }

    // Replaces the filters (a Map key → expression) and/or the sort in one update; what is left out is kept
    setState({ filters, sort } = {}) {
        if (filters !== undefined) {
            this._filters = new Map([...filters].filter(([, expression]) => expression.trim()))
        }
        if (sort !== undefined) this._sort = copySort(sort)
        this.update()
    }

    // MARK: targets
    // Key of a target of the public API: { column: label } (the first match), { level: name } or { ilevel: n };
    // null when unknown
    keyOf(target) {
        if ("column" in target) {
            const [iloc] = this.data.columns.locate(target.column)
            return iloc === undefined ? null : columnKey(iloc)
        }
        if ("level" in target) {
            const level = this.data.index.levelOf(target.level)
            return level === -1 ? null : levelKey(level)
        }
        if ("ilevel" in target) {
            return this.data.index.ilevels.includes(target.ilevel) ? levelKey(target.ilevel) : null
        }
        return null
    }

    // Target of a key: a level by its name when that finds it, otherwise by its position
    targetOf(key) {
        const [axis, n] = parseKey(key)
        if (axis === "col") return { column: this.data.columns.values[n] }
        const name = this.data.index.names?.[n]
        return this.data.index.levelOf(name) === n ? { level: name } : { ilevel: n }
    }

    // The only place that computes the visible rows from the filters and the sort. Always a new array,
    // sorted before invalidateCache(): a view index that was taken from it never sees it change.
    update() {
        const predicate = createPredicate(this._filters, key => this.valueGetter(key))
        const ilocs = this.data.index.ilocs
        this._visibleIndices = predicate ? ilocs.filter(predicate) : ilocs
        if (this._sort.length) this.sortRows(this._sort)
        this.invalidateCache()
    }

    // Level by level: a later level decides only ties on all earlier ones; ties on every level keep data order
    // (the sort is stable). The comparators are built once, not per comparison
    sortRows(sort) {
        const comparators = sort.map(({ key, direction }) => {
            const valueAt = this.valueGetter(key)
            const compare = sortComparator(createComparator(this.dtypeOf(key), this.locale), direction)
            return (a, b) => compare(valueAt(a), valueAt(b))
        })
        this._visibleIndices.sort((a, b) => {
            for (const compare of comparators) {
                const result = compare(a, b)
                if (result) return result
            }
            return 0
        })
    }

    // Unique non-null values of a column or index level in the rows that pass every other filter,
    // so a value list does not narrow itself: a Map value → number of those rows, ascending in the dtype's order
    optionValues(key) {
        const filters = new Map(this._filters)
        filters.delete(key)
        const predicate = createPredicate(filters, k => this.valueGetter(k))
        const ilocs = this.data.index.ilocs
        const valueAt = this.valueGetter(key)
        const counts = new Map()
        for (const iloc of predicate ? ilocs.filter(predicate) : ilocs) {
            const value = valueAt(iloc)
            if (value != null) counts.set(value, (counts.get(value) ?? 0) + 1)
        }
        // sorting the keys, not [value, count] pairs: about twice as fast with many unique values
        const sorted = [...counts.keys()].sort(createComparator(this.dtypeOf(key), this.locale))
        return new Map(sorted.map(value => [value, counts.get(value)]))
    }

    // A function data iloc → the key's value in that row
    valueGetter(key) {
        const [axis, n] = parseKey(key)
        if (axis === "col") {
            const { values } = this.data
            return i => values[i][n]
        }
        const { values } = this.data.index
        return i => Array.isArray(values[i]) ? values[i][n] : values[i]
    }

    dtypeOf(key) {
        const [axis, n] = parseKey(key)
        const { dtypes } = axis === "col" ? this.data.columns : this.data.index
        return dtypes?.[n]
    }

    // Clear cached computed properties
    invalidateCache() {
        this._viewIndex = null
        this._viewColumns = null
    }

    // Number of visible rows
    get length() {
        return this._visibleIndices.length
    }
}
