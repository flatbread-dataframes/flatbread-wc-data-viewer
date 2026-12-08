import { escapeHTML } from "../../build/html.js"

export class RecordBuilder {
    constructor(dataViewer) {
        this.dataViewer = dataViewer
    }

    buildRecord() {
        const content = this.dataViewer.currentRecord
            ? `${this.buildRecordNavigation()}${this.buildRecordFields()}`
            : this.buildEmptyRecord()
        return `<div class="record-view">${content}</div>`
    }

    // No rows in the view: only the exit button, so the record view can still be left
    buildEmptyRecord() {
        return `
            <nav class="record-navigation">
                <div class="nav-buttons"></div>
                <div class="record-info">
                    <span class="record-position">No records</span>
                </div>
                <button data-nav="exit" class="exit-button">✕</button>
            </nav>
        `
    }

    buildRecordNavigation() {
        const current = this.dataViewer.currentRecordIndex + 1
        const total = this.dataViewer.view.length
        const record = this.dataViewer.currentRecord

        const indexAttrs = this.dataViewer.view.index.attrs
        const indexDisplay = Array.isArray(record.row.loc)
            ? record.row.loc.map((value, level) => {
                const attrs = indexAttrs[level]
                return this.dataViewer.formatter.formatValue(value, attrs.dtype, attrs.formatOptions)
            }).join(" | ")
            : this.dataViewer.formatter.formatValue(
                record.row.loc,
                indexAttrs[0]?.dtype,
                indexAttrs[0]?.formatOptions
            )

        return `
            <nav class="record-navigation">
                <div class="nav-buttons">
                    <button data-nav="first">⏮</button>
                    <button data-nav="prev">◀</button>
                    <button data-nav="next">▶</button>
                    <button data-nav="last">⏭</button>
                </div>
                <div class="record-info">
                    <span class="record-position">Record ${current} of ${total}</span>
                    <span class="record-index">${escapeHTML(indexDisplay)}</span>
                </div>
                <button data-nav="exit" class="exit-button">✕</button>
            </nav>
        `
    }

    buildRecordFields() {
        if (!this.dataViewer.view.columns.isMultiIndex) {
            return this.buildFlatFields()
        }
        return this.buildGroupedFields()
    }

    buildFlatFields() {
        const record = this.dataViewer.currentRecord
        const fields = this.dataViewer.view.columns.values.map((columnValue, iloc) => {
            const value = record.values[iloc]
            const attrs = this.dataViewer.view.columns.attrs[iloc]
            return this.buildRecordField(columnValue, value, attrs.dtype, attrs.formatOptions, iloc)
        })

        return `<div class="record-body flat" style="--rows: ${fields.length}"><div class="record-fields">${fields.join("")}</div></div>`
    }

    buildGroupedFields() {
        const groups = this.buildFieldGroups()
        const rows = groups.reduce((sum, group) => sum + group.fields.length + 2, 0)
        return `<div class="record-body" style="--rows: ${rows}">${groups.map(group => this.buildFieldGroup(group)).join("")}</div>`
    }

    buildFieldGroups() {
        const record = this.dataViewer.currentRecord
        const groups = new Map()

        this.dataViewer.view.columns.values.forEach((columnValue, iloc) => {
            const value = record.values[iloc]
            const attrs = this.dataViewer.view.columns.attrs[iloc]

            const groupPath = Array.isArray(columnValue) ? columnValue.slice(0, -1) : []
            const fieldLabel = Array.isArray(columnValue) ? columnValue.at(-1) : columnValue

            const groupKey = groupPath.join(" > ") || "Fields"

            if (!groups.has(groupKey)) {
                groups.set(groupKey, {
                    path: groupPath,
                    fields: []
                })
            }

            groups.get(groupKey).fields.push({
                label: fieldLabel,
                value: value,
                dtype: attrs.dtype,
                formatOptions: attrs.formatOptions,
                iloc
            })
        })

        return Array.from(groups.values())
    }

    buildFieldGroup(group) {
        const fields = group.fields.map(field =>
            this.buildRecordField(field.label, field.value, field.dtype, field.formatOptions, field.iloc)
        ).join("")

        const groupTitle = group.path.length > 0 ? group.path.at(-1) : "Fields"

        return `
            <div class="field-group">
                <h3 class="group-title">${escapeHTML(groupTitle)}</h3>
                <div class="record-fields">${fields}</div>
            </div>
        `
    }

    // iloc: the view column of the field, read back by field-click
    buildRecordField(label, value, dtype, formatOptions, iloc) {
        const formattedValue = this.dataViewer.formatter.formatValue(value, dtype, formatOptions)

        return `
            <div class="record-field" data-col="${iloc}">
                <label class="field-label">${escapeHTML(label)}:</label>
                <span class="field-value" data-dtype="${dtype}">${escapeHTML(formattedValue)}</span>
            </div>
        `
    }
}
