import { splitParts, parseFilterValue, quoteExact, describeFilter } from "../data/filter.js"
import { toText } from "../data/text.js"
import { TruncationTooltip } from "./truncation-tooltip.js"
import "./option-select.js"
import { tooltipSheet } from "../styles/tooltip.js"

// The value of a ="…" part (the parts the list owns), or null for any other part
const exactValue = part => {
    const [parsed] = parseFilterValue(part)
    return parsed.type === "exact" && parsed.caseSensitive ? parsed.pattern : null
}

// A single unquoted contains term without operators (not *x*), copied into the search when the
// list opens; null otherwise
const plainTerm = expression => {
    const parts = splitParts(expression)
    if (parts.length !== 1) return null
    const [parsed] = parseFilterValue(parts[0])
    const plain = parsed.type === "contains" && !parsed.caseSensitive && parsed.pattern === parts[0].toLowerCase()
    return plain ? parts[0] : null
}

// The list shows text, so 1 and "1" are one option: their counts are summed, the first position is kept
const mergeByText = counts => {
    const merged = new Map()
    for (const [value, count] of counts) {
        const text = toText(value)
        merged.set(text, (merged.get(text) ?? 0) + count)
    }
    return merged
}

// The list's orders: the view's (dtype-aware) order and its reverse, or by number of rows with ties
// in value order (toSorted is stable)
const ORDERS = {
    "value": texts => texts,
    "value-desc": texts => texts.toReversed(),
    "count-desc": (texts, counts) => texts.toSorted((a, b) => counts.get(b) - counts.get(a)),
    "count-asc": (texts, counts) => texts.toSorted((a, b) => counts.get(a) - counts.get(b)),
}

const ORDER_LABELS = {
    "value": "Ascending",
    "value-desc": "Descending",
    "count-desc": "Most common",
    "count-asc": "Least common",
}

// How a part is read, for the breakdown (see describeFilter)
const READINGS = {
    contains: pattern => `contains "${pattern}"`,
    exact: pattern => `equals "${pattern}"`,
    startsWith: pattern => `starts with "${pattern}"`,
    endsWith: pattern => `ends with "${pattern}"`,
    null: () => "is null",
    notNull: () => "is not null",
    empty: () => "is empty or null",
}

const NOTES = {
    wildcard: "* only works at the start or end; here it is a character",
    quote: "quotes only work around a whole part; here it is a character",
    negation: "! only works in !null; here it is a character",
    spaces: "the spaces after the operator are part of the text",
    emptyPattern: "no text after the operator",
}

class FilterCombo extends HTMLElement {
    static _instanceCount = 0

    static get observedAttributes() {
        return ["placeholder", "disabled"]
    }

    static get defaults() {
        // minAverageCount: counts are shown when values occur at least this often on average (rows / unique values)
        // optionOrder: "value" | "value-desc" | "count-desc" | "count-asc"
        return { maxOptions: 50, minAverageCount: 2, optionOrder: "value" }
    }

    constructor() {
        super()
        this.attachShadow({ mode: "open" })
        this._instanceId = FilterCombo._instanceCount++
        this._anchorName = `--fc-${this._instanceId}`
        this._options = null          // Map text → number of rows, in list order
        this._layout = null           // { pinned, items }: the list's order, fixed until the next layout
        this._consumedTerm = null     // the plain term copied into the search; replaced by the first tick
        this._highlightIndex = -1
        this.maxOptions = FilterCombo.defaults.maxOptions
        this.minAverageCount = FilterCombo.defaults.minAverageCount
        this.optionOrder = FilterCombo.defaults.optionOrder   // the user's choice, kept while the page lives
        this.optionTooltip = new TruncationTooltip(this, { targets: ".option:not(.results) .label" })

        this.handleInput = this.handleInput.bind(this)
        this.handleKeydown = this.handleKeydown.bind(this)
        this.handleClear = this.handleClear.bind(this)
        this.handleTriggerClick = this.handleTriggerClick.bind(this)
        this.handlePopoverToggle = this.handlePopoverToggle.bind(this)
        this.handlePopoverClick = this.handlePopoverClick.bind(this)
        this.handleSearchInput = this.handleSearchInput.bind(this)
        this.handleSearchKeydown = this.handleSearchKeydown.bind(this)
        this.handleOrderChange = this.handleOrderChange.bind(this)
        this.handleListScroll = this.handleListScroll.bind(this)
        this.handleTabClick = this.handleTabClick.bind(this)
        this.handleTabListKeydown = this.handleTabListKeydown.bind(this)
        this.handleSummaryKeydown = this.handleSummaryKeydown.bind(this)
        this.handlePopoverKeydown = this.handlePopoverKeydown.bind(this)
        this.handleEditorInput = this.handleEditorInput.bind(this)
        this.handleEditorKeydown = this.handleEditorKeydown.bind(this)
    }

    // MARK: lifecycle
    connectedCallback() {
        this.render()
        this.addEventListeners()
    }

    disconnectedCallback() {
        this.removeEventListeners()
    }

    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue) return
        this.updateAttributes()
    }

    addEventListeners() {
        this.input.addEventListener("input", this.handleInput)
        this.input.addEventListener("keydown", this.handleKeydown)
        this.shadowRoot.querySelector(".clear").addEventListener("click", this.handleClear)
        this.shadowRoot.querySelector(".trigger").addEventListener("click", this.handleTriggerClick)
        this.popover.addEventListener("beforetoggle", this.handlePopoverToggle)
        this.popover.addEventListener("click", this.handlePopoverClick)
        this.search.addEventListener("input", this.handleSearchInput)
        this.search.addEventListener("keydown", this.handleSearchKeydown)
        this.order.addEventListener("change", this.handleOrderChange)
        this.list.addEventListener("scroll", this.handleListScroll)
        this.optionTooltip.addEventListeners()
        this.tabList.addEventListener("click", this.handleTabClick)
        this.tabList.addEventListener("keydown", this.handleTabListKeydown)
        this.summary.addEventListener("keydown", this.handleSummaryKeydown)
        this.popover.addEventListener("keydown", this.handlePopoverKeydown)
        this.editor.addEventListener("input", this.handleEditorInput)
        this.editor.addEventListener("keydown", this.handleEditorKeydown)
    }

    removeEventListeners() {
        this.input.removeEventListener("input", this.handleInput)
        this.input.removeEventListener("keydown", this.handleKeydown)
        this.shadowRoot.querySelector(".clear").removeEventListener("click", this.handleClear)
        this.shadowRoot.querySelector(".trigger").removeEventListener("click", this.handleTriggerClick)
        this.popover.removeEventListener("beforetoggle", this.handlePopoverToggle)
        this.popover.removeEventListener("click", this.handlePopoverClick)
        this.search.removeEventListener("input", this.handleSearchInput)
        this.search.removeEventListener("keydown", this.handleSearchKeydown)
        this.order.removeEventListener("change", this.handleOrderChange)
        this.list.removeEventListener("scroll", this.handleListScroll)
        this.optionTooltip.removeEventListeners()
        this.tabList.removeEventListener("click", this.handleTabClick)
        this.tabList.removeEventListener("keydown", this.handleTabListKeydown)
        this.summary.removeEventListener("keydown", this.handleSummaryKeydown)
        this.popover.removeEventListener("keydown", this.handlePopoverKeydown)
        this.editor.removeEventListener("input", this.handleEditorInput)
        this.editor.removeEventListener("keydown", this.handleEditorKeydown)
    }

    // MARK: get/set
    get input() {
        return this.shadowRoot.querySelector("input[type='text']")
    }

    get popover() {
        return this.shadowRoot.querySelector(".dropdown")
    }

    get search() {
        return this.shadowRoot.querySelector(".search")
    }

    get order() {
        return this.shadowRoot.querySelector(".order")
    }

    get list() {
        return this.shadowRoot.querySelector(".list")
    }

    get editor() {
        return this.shadowRoot.querySelector(".editor")
    }

    get breakdown() {
        return this.shadowRoot.querySelector(".breakdown")
    }

    get summary() {
        return this.shadowRoot.querySelector(".syntax summary")
    }

    get tabList() {
        return this.shadowRoot.querySelector("[role='tablist']")
    }

    get tabs() {
        return this.shadowRoot.querySelectorAll("[role='tab']")
    }

    get panels() {
        return this.shadowRoot.querySelectorAll("[role='tabpanel']")
    }

    get selectedTab() {
        return this.tabList.querySelector("[aria-selected='true']")
    }

    get activeTab() {
        return this.selectedTab.dataset.tab
    }

    // The tab the list opens on: Values for what the list can show (nothing, a plain term or only
    // ticked values), Expression for anything else
    get initialTab() {
        const simple = plainTerm(this.value) !== null || splitParts(this.value).every(part => exactValue(part) !== null)
        return simple ? "values" : "expression"
    }

    // The stops Tab cycles through while the list is open, in order
    get focusStops() {
        return this.activeTab === "values"
            ? [this.selectedTab, this.search, this.order]
            : [this.selectedTab, this.editor, this.summary]
    }

    get isOpen() {
        return this.popover?.matches(":popover-open") ?? false
    }

    get optionElements() {
        return this.list?.querySelectorAll(".option") ?? []
    }

    // Values ticked in the list: the ="…" parts of the expression
    get selectedValues() {
        return splitParts(this.value).map(exactValue).filter(value => value !== null)
    }

    // The values the list shows for the search, dimmed ones included: what "Select all" acts on
    get results() {
        if (!this._layout) return []
        const { pinned, items } = this._layout
        return [...pinned, ...items]
    }

    // Not every match is rendered: "Select all" can only deselect then
    get isCapped() {
        return (this._layout?.items.length ?? 0) > this.maxOptions
    }

    get value() {
        return this.input ? this.input.value : ""
    }

    // The input holds the only state; the editor and its breakdown follow it
    set value(val) {
        if (!this.input) return
        this.input.value = val
        this.syncEditor()
    }

    get options() {
        return this._options
    }

    // A Map value → number of rows, as View.optionValues gives it.
    // Refreshed options keep the order (no re-sort under the cursor); it changes on open and on search
    set options(counts) {
        this._options = counts && mergeByText(counts)
        if (!this._layout) this.layoutOptions()
        this.renderOptions()
    }

    // No counts in a (mostly) unique column, such as an id or a measurement: a list of 1s says nothing.
    // Over the options under the other filters, like the counts themselves
    get showCounts() {
        const counts = [...this._options?.values() ?? []]
        const rows = counts.reduce((sum, count) => sum + count, 0)
        return counts.length > 0 && rows >= this.minAverageCount * counts.length
    }

    // The chosen order; value order while the counts are hidden, as the count orders are then
    get listOrder() {
        const order = ORDERS[this.optionOrder] ? this.optionOrder : "value"
        return order.startsWith("count") && !this.showCounts ? "value" : order
    }

    get placeholder() {
        return this.getAttribute("placeholder") ?? ""
    }

    set placeholder(val) {
        if (val) this.setAttribute("placeholder", val)
        else this.removeAttribute("placeholder")
    }

    get disabled() {
        return this.hasAttribute("disabled")
    }

    set disabled(val) {
        if (val) this.setAttribute("disabled", "")
        else this.removeAttribute("disabled")
    }

    // MARK: api
    focus() {
        this.input?.focus()
    }

    blur() {
        this.input?.blur()
    }

    clear() {
        if (this.input && this.input.value !== "") {
            this.value = ""
            this.dispatchFilterEvent("")
        }
    }

    // The options depend on the other filters: an open list asks again, a closed one asks when it opens
    refreshOptions() {
        if (this.isOpen) this.requestOptions()
    }

    requestOptions() {
        this.dispatchEvent(new CustomEvent("filter-options-request", {
            bubbles: true,
            composed: true
        }))
    }

    // Replaces the ="…" parts with values; other parts stay in order, except a consumed plain term
    setSelection(values) {
        const parts = splitParts(this.value).filter(part => part !== this._consumedTerm)
        this._consumedTerm = null
        const kept = parts.filter(part => exactValue(part) === null)
        this.value = [...kept, ...[...new Set(values)].map(quoteExact)].join(", ")
        this.dispatchFilterEvent(this.value)
        this.syncChecks()
    }

    toggleValue(text) {
        const selected = this.selectedValues
        this.setSelection(selected.includes(text) ? selected.filter(value => value !== text) : [...selected, text])
    }

    // Unticks the results when all are ticked, ticks them all otherwise; capped, it only unticks
    toggleResults() {
        const { checked, disabled } = this.resultsState()
        if (disabled) return
        const results = new Set(this.results)
        const selected = this.selectedValues
        this.setSelection(checked || this.isCapped
            ? selected.filter(value => !results.has(value))
            : [...selected, ...results])
    }

    showTab(name) {
        this.tabs.forEach(tab => {
            const selected = tab.dataset.tab === name
            tab.ariaSelected = String(selected)
            tab.tabIndex = selected ? 0 : -1
        })
        this.panels.forEach(panel => panel.hidden = panel.dataset.tab !== name)
    }

    // MARK: render
    render() {
        const sheet = new CSSStyleSheet()
        sheet.replaceSync(`
            :host {
                display: grid;
                grid-template-columns: 1fr auto auto;
            }
            .anchor {
                display: grid;
                grid-template-columns: subgrid;
                grid-column: 1 / -1;
                anchor-name: ${this._anchorName};
            }
            input[type="text"] {
                min-width: 0;
                padding: 4px 6px;
                border: 1px solid var(--dv-border);
                border-right: none;
                border-radius: 4px 0 0 4px;
                background: transparent;
                color: inherit;
                font: inherit;
            }
            input[type="text"]:focus {
                outline: 2px solid var(--focus-color, Highlight);
                outline-offset: -1px;
                z-index: 1;
            }
            .anchor button {
                display: grid;
                place-items: center;
                border: 1px solid var(--dv-border);
                border-left: none;
                background: color-mix(in srgb, currentColor 8%, transparent);
                font: inherit;
                color: inherit;
                cursor: pointer;
                padding: 2px 6px;
            }
            .anchor button:hover:not(:disabled) {
                background: color-mix(in srgb, currentColor 12%, transparent);
            }
            .anchor button:disabled {
                opacity: 0.5;
                cursor: default;
            }
            .clear {
                font-size: 0.875em;
                opacity: 0.7;
            }
            .clear:hover:not(:disabled) {
                opacity: 1;
            }
            .trigger {
                border-radius: 0 4px 4px 0;
                font-size: 0.75em;
            }

            .dropdown {
                position: fixed;
                position-anchor: ${this._anchorName};
                top: anchor(bottom);
                left: anchor(left);
                position-try-fallbacks: --align-right;
                box-sizing: border-box;
                width: max(20rem, anchor-size(width));
                height: 18rem;
                margin: 0;
                margin-top: .25rem;
                padding: 0;
                border: 1px solid var(--dv-border);
                border-radius: 4px;
                background: var(--dv-bg, white);
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
                color: inherit;
                overflow: hidden;
                font-weight: normal;
            }
            /* no room on the right: align the right edges (flip-inline put it at the viewport's left edge) */
            @position-try --align-right {
                left: auto;
                right: anchor(right);
            }
            .dropdown:popover-open {
                display: flex;
                flex-direction: column;
            }
            [role="tablist"] {
                display: flex;
                border-bottom: 1px solid var(--dv-border);
            }
            [role="tab"] {
                flex: 1;
                padding: 4px 8px;
                border: none;
                border-bottom: 2px solid transparent;
                background: none;
                color: inherit;
                font: inherit;
                opacity: 0.7;
                cursor: pointer;
            }
            [role="tab"]:hover {
                opacity: 1;
            }
            [role="tab"][aria-selected="true"] {
                border-bottom-color: var(--focus-color, Highlight);
                opacity: 1;
            }
            /* focus as on the header's small buttons: a tint, no outline */
            :is([role="tab"], .syntax summary):focus {
                outline: none;
            }
            :is([role="tab"], .syntax summary):focus-visible {
                background: color-mix(in srgb, var(--focus-color, Highlight) 15%, var(--dv-bg, white));
            }
            [role="tabpanel"] {
                display: flex;
                flex-direction: column;
                flex: 1;
                min-height: 0;
            }
            [role="tabpanel"][hidden] {
                display: none;
            }
            .list {
                flex: 1;
                overflow-y: auto;
            }
            [role="tabpanel"][data-tab="expression"] {
                gap: 6px;
                padding: 6px;
                text-align: start;
                white-space: normal;
            }
            .editor {
                box-sizing: border-box;
                width: 100%;
                padding: 4px 6px;
                border: 1px solid var(--dv-border);
                border-radius: 4px;
                background: transparent;
                color: inherit;
                font: inherit;
                resize: none;
            }
            .editor:focus {
                outline: 2px solid var(--focus-color, Highlight);
                outline-offset: -1px;
            }
            .breakdown {
                flex: 1;
                min-height: 0;
                overflow-y: auto;
                margin: 0;
                padding: 0;
                list-style: none;
                font-size: 0.875em;
            }
            .breakdown code,
            .syntax code {
                color: color-mix(in srgb, currentColor 60%, transparent);
            }
            .breakdown li {
                padding: 1px 0;
            }
            .breakdown .note {
                padding-left: 1em;
                color: color-mix(in srgb, currentColor 70%, transparent);
            }
            .syntax {
                border-top: 1px solid var(--dv-border);
                padding-top: 4px;
                font-size: 0.875em;
            }
            .syntax summary {
                cursor: pointer;
            }
            .syntax dl {
                display: grid;
                grid-template-columns: auto 1fr auto 1fr;
                gap: 2px 8px;
                margin: 4px 0 0;
            }
            .syntax dd {
                margin: 0;
            }
            .search-row {
                display: flex;
                border-bottom: 1px solid var(--dv-border);
            }
            .search {
                box-sizing: border-box;
                flex: 1;
                min-width: 0;
                padding: 4px 6px;
                border: none;
                background: var(--dv-bg, white);
                color: inherit;
                font: inherit;
            }
            .order {
                flex: none;
                width: calc(12ch + 2em);
                border-left: 1px solid var(--dv-border);
                background: var(--dv-bg, white);
                font-size: 0.875em;
            }
            :is(.search, .order):focus {
                outline: 2px solid var(--focus-color, Highlight);
                outline-offset: -2px;
            }
            .separator {
                border-top: 1px solid var(--dv-border);
            }
            .option {
                display: flex;
                align-items: center;
                gap: 6px;
                padding: 4px 8px;
                cursor: pointer;
                user-select: none;
            }
            .option.dimmed {
                opacity: 0.5;
            }
            .option.results {
                border-bottom: 1px solid var(--dv-border);
            }
            .option.disabled {
                opacity: 0.5;
                cursor: default;
            }
            .option:hover {
                background: color-mix(in srgb, currentColor 8%, transparent);
            }
            .option.highlighted {
                background: color-mix(in srgb, var(--focus-color) 20%, var(--dv-bg, white));
            }
            .option .label {
                min-width: 0;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            /* the label takes the ellipsis, the count always stays visible */
            .option .count {
                flex: none;
                margin-left: auto;
                padding-left: 8px;
                color: color-mix(in srgb, currentColor 50%, transparent);
                font-size: 0.875em;
                font-variant-numeric: tabular-nums;
            }
            .option input[type="checkbox"] {
                margin: 0;
            }
            .message {
                padding: 8px 12px;
                color: color-mix(in srgb, currentColor 50%, transparent);
                font-size: 0.875em;
            }
            .footer[hidden] {
                display: none;
            }
            .footer {
                border-top: 1px solid var(--dv-border);
            }
        `)
        this.shadowRoot.adoptedStyleSheets = [tooltipSheet, sheet]
        this.shadowRoot.innerHTML = `
            <div class="anchor">
                <input type="text">
                <button type="button" class="clear" tabindex="-1">🞨</button>
                <button type="button" class="trigger" tabindex="-1">▾</button>
            </div>
            <div class="dropdown" popover="auto">
                <div role="tablist">
                    <button type="button" role="tab" id="values-tab" data-tab="values" aria-controls="values-panel" aria-selected="true" tabindex="0">Values</button>
                    <button type="button" role="tab" id="expression-tab" data-tab="expression" aria-controls="expression-panel" aria-selected="false" tabindex="-1">Expression</button>
                </div>
                <div role="tabpanel" id="values-panel" data-tab="values" aria-labelledby="values-tab">
                    <div class="search-row">
                        <input type="search" class="search" placeholder="Search values" autofocus>
                        <option-select class="order" label="Order of the values"></option-select>
                    </div>
                    <div class="list"><div class="message">Loading…</div></div>
                    <div class="message footer" hidden></div>
                </div>
                <div role="tabpanel" id="expression-panel" data-tab="expression" aria-labelledby="expression-tab" hidden>
                    <textarea class="editor" rows="3" spellcheck="false" placeholder="Filter expression" aria-label="Filter expression" aria-describedby="breakdown"></textarea>
                    <ul class="breakdown" id="breakdown"></ul>
                    <details class="syntax">
                        <summary>Syntax</summary>
                        <dl>
                            <dt><code>a, b</code></dt><dd>either</dd>
                            <dt><code>x</code></dt><dd>contains</dd>
                            <dt><code>=x</code></dt><dd>equals</dd>
                            <dt><code>*x*</code></dt><dd>contains</dd>
                            <dt><code>x*</code></dt><dd>starts with</dd>
                            <dt><code>*x</code></dt><dd>ends with</dd>
                            <dt><code>null</code></dt><dd>is null</dd>
                            <dt><code>!null</code></dt><dd>is not null</dd>
                            <dt><code>empty</code></dt><dd>empty or null</dd>
                            <dt><code>"…"</code></dt><dd>literal, exact case</dd>
                        </dl>
                    </details>
                </div>
                <!-- inside the dropdown: a click in the tooltip is a click in the dropdown, not a light dismiss -->
                ${TruncationTooltip.markup}
            </div>
        `
        this.updateAttributes()
    }

    // In the chosen order. With an empty search, ticked values are pinned on top (dimmed when not in
    // the options); with a search, only matches, ticked ones in place and dimmed ones pinned (they have no place)
    layoutOptions() {
        if (!this._options) return
        const texts = ORDERS[this.listOrder]([...this._options.keys()], this._options)
        const search = this.search.value.trim().toLowerCase()
        if (search) {
            const matches = text => text.toLowerCase().includes(search)
            const present = new Set(texts)
            this._layout = {
                pinned: this.selectedValues.filter(text => !present.has(text) && matches(text)),
                items: texts.filter(matches),
            }
            return
        }
        const selected = new Set(this.selectedValues)
        const present = new Set(texts)
        const dimmed = [...selected].filter(text => !present.has(text))
        this._layout = {
            pinned: [...texts.filter(text => selected.has(text)), ...dimmed],
            items: texts.filter(text => !selected.has(text)),
        }
    }

    // The combo always gets the full list; narrowing and the cap are a matter of rendering
    renderOptions() {
        if (!this._options || !this._layout) return
        const { pinned, items } = this._layout
        const selected = new Set(this.selectedValues)
        const counts = this._options
        const shown = items.slice(0, this.maxOptions)
        const pinnedPresent = pinned.filter(text => counts.has(text)).length
        // a dimmed value is not in the options, so it gets no count
        const countOf = this.showCounts ? text => counts.get(text) : () => undefined

        this.syncOrder()
        const nodes = this.results.length ? [this.buildResultsOption()] : []
        nodes.push(...pinned.map(text => this.buildOption(text, selected.has(text), !counts.has(text), countOf(text))))
        if (pinned.length && shown.length) nodes.push(this.buildElement("div", "separator"))
        nodes.push(...shown.map(text => this.buildOption(text, selected.has(text), false, countOf(text))))
        if (!pinned.length && !items.length) {
            nodes.push(this.buildElement("div", "message", counts.size ? "No matches" : "No values"))
        }
        this.optionTooltip.hide()   // its option is about to be replaced
        this.list.replaceChildren(...nodes)
        const highlighted = this.optionElements[this._highlightIndex]
        highlighted?.classList.add("highlighted")
        if (highlighted) this.optionTooltip.showForKeyboard(highlighted.querySelector(".label"))   // e.g. after a tick

        // dimmed values are not counted
        const footer = this.shadowRoot.querySelector(".footer")
        footer.hidden = shown.length === items.length
        footer.textContent = `${pinnedPresent + shown.length} of ${(pinnedPresent + items.length).toLocaleString()} — type to narrow`
    }

    // The count orders are offered only while the counts are shown. Only they come and go, so the
    // options are set again only when their number changes
    syncOrder() {
        const showCounts = this.showCounts
        const options = Object.entries(ORDER_LABELS)
            .filter(([value]) => showCounts || !value.startsWith("count"))
            .map(([value, label]) => ({ value, label }))
        if (this.order.options.length !== options.length) this.order.options = options
        this.order.value = this.listOrder
    }

    buildOption(text, checked, dimmed, count) {
        const option = this.buildElement("div", "option")
        option.classList.toggle("dimmed", dimmed)
        option.dataset.value = text
        const checkbox = Object.assign(document.createElement("input"), { type: "checkbox", tabIndex: -1, checked })
        option.append(checkbox, this.buildElement("span", "label", text))
        if (count !== undefined) option.append(this.buildElement("span", "count", count.toLocaleString()))
        return option
    }

    buildResultsOption() {
        const option = this.buildElement("div", "option results")
        const checkbox = Object.assign(document.createElement("input"), { type: "checkbox", tabIndex: -1 })
        option.append(checkbox, this.buildElement("span", "label", "Select all"))
        this.applyResultsState(option)
        return option
    }

    buildElement(tag, className, text = "") {
        return Object.assign(document.createElement(tag), { className, textContent: text })
    }

    // One line per part, notes under it; text through the DOM, not markup
    renderBreakdown() {
        this.breakdown.replaceChildren(...describeFilter(this.value).flatMap(part => this.buildBreakdownLines(part)))
    }

    buildBreakdownLines({ source, type, pattern, caseSensitive, notes }) {
        const line = this.buildElement("li", "", ` ${READINGS[type](pattern)}${caseSensitive ? " · exact case" : ""}`)
        line.prepend(this.buildElement("code", "", source))
        return [line, ...notes.map(note => this.buildElement("li", "note", `⚠ ${NOTES[note]}`))]
    }

    updateAttributes() {
        const input = this.input
        if (!input) return

        const placeholder = this.getAttribute("placeholder")
        if (placeholder !== null) input.placeholder = placeholder
        else input.removeAttribute("placeholder")

        const disabled = this.hasAttribute("disabled")
        input.disabled = disabled
        this.shadowRoot.querySelector(".clear").disabled = disabled
        this.shadowRoot.querySelector(".trigger").disabled = disabled
    }

    // MARK: helpers
    // Setting an unchanged value would move the caret
    syncEditor() {
        if (this.editor.value !== this.value) this.editor.value = this.value
        this.renderBreakdown()
    }

    syncChecks() {
        const selected = new Set(this.selectedValues)
        this.list.querySelectorAll(".option:not(.results)").forEach(option => {
            option.querySelector("input").checked = selected.has(option.dataset.value)
        })
        const resultsOption = this.list.querySelector(".results")
        if (resultsOption) this.applyResultsState(resultsOption)
    }

    // Checked when all results are ticked, indeterminate when some are; disabled when capped with none ticked
    resultsState() {
        const selected = new Set(this.selectedValues)
        const results = this.results
        const ticked = results.filter(text => selected.has(text)).length
        return {
            checked: results.length > 0 && ticked === results.length,
            indeterminate: ticked > 0 && ticked < results.length,
            disabled: !results.length || (this.isCapped && !ticked),
        }
    }

    applyResultsState(option) {
        const { checked, indeterminate, disabled } = this.resultsState()
        Object.assign(option.querySelector("input"), { checked, indeterminate, disabled })
        option.classList.toggle("disabled", disabled)
        option.title = disabled && this.isCapped ? "Type to narrow the list to select all" : ""
    }

    toggleOption(option) {
        if (option.classList.contains("results")) this.toggleResults()
        else this.toggleValue(option.dataset.value)
    }

    // The tooltip follows the highlight, so a value cut off by the ellipsis can be read from the keyboard
    setHighlight(index) {
        this._highlightIndex = index
        this.optionElements.forEach((option, i) => option.classList.toggle("highlighted", i === index))
        this.optionElements[index]?.scrollIntoView({ block: "nearest" })
        this.optionTooltip.showForKeyboard(this.optionElements[index]?.querySelector(".label") ?? null)
    }

    // The element that has focus in a panel: the browser focuses it on open through autofocus
    focusTargetOf(tab) {
        return tab === "values" ? this.search : this.editor
    }

    // Tab and Shift+Tab cycle through the stops: the next element in DOM order is elsewhere in the
    // header, and the popover would stay open behind it
    cycleFocus(step) {
        const stops = this.focusStops
        const index = stops.indexOf(this.shadowRoot.activeElement)
        const next = index < 0 ? (step > 0 ? 0 : stops.length - 1) : (index + step + stops.length) % stops.length
        stops[next].focus()
    }

    // Closed from the keyboard: focus back to the input, whose keys apply again
    closeList() {
        this.popover.hidePopover()
        this.input.focus()
    }

    dispatchFilterEvent(value) {
        this.dispatchEvent(new CustomEvent("filter-input", {
            detail: { value },
            bubbles: true
        }))
    }

    // MARK: handlers
    // Typing filters the table and never opens the list
    handleInput() {
        this.dispatchFilterEvent(this.input.value)
    }

    // The list's keys are on the search field, which has focus while the list is open
    handleKeydown(event) {
        if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            this.clear()
            return
        }

        if (event.key === "ArrowDown" && event.altKey) {
            event.preventDefault()
            event.stopPropagation()
            this.popover.showPopover()
            return
        }

        if (!this.shouldAllowNavigation(event)) {
            event.stopPropagation()
        }
    }

    shouldAllowNavigation(event) {
        const cursorPos = this.input.selectionStart
        const isEmpty = this.input.value === ""

        switch (event.key) {
            case "ArrowUp":
            case "ArrowDown":
                return true
            case "ArrowLeft":
            case "Home":
                return isEmpty || cursorPos === 0
            case "ArrowRight":
            case "End":
                return isEmpty || cursorPos === this.input.value.length
            default:
                return false
        }
    }

    handleClear() {
        this.clear()
        this.input.focus()
    }

    handleTriggerClick() {
        if (this.isOpen) {
            this.popover.hidePopover()
        } else {
            this.popover.showPopover()
        }
    }

    // beforetoggle: the search and the list are ready when the popover shows
    handlePopoverToggle(event) {
        this._layout = null
        this._highlightIndex = -1
        if (event.newState === "open") {
            this._consumedTerm = plainTerm(this.value)
            this.search.value = this._consumedTerm ?? ""
            this.syncEditor()
            this.editor.setSelectionRange(this.editor.value.length, this.editor.value.length)
            this.showTab(this.initialTab)
            this.popover.querySelector("[autofocus]")?.removeAttribute("autofocus")
            this.focusTargetOf(this.activeTab)?.setAttribute("autofocus", "")
            this.requestOptions()
        } else {
            this._consumedTerm = null
            this.optionTooltip.hide()
            // closed natively (Escape on a stop without its own handling): focus would be lost.
            // Light dismiss moves focus before the popover closes, so it is left alone
            if (this.popover.contains(this.shadowRoot.activeElement)) this.input.focus()
        }
    }

    handlePopoverClick(event) {
        const option = event.target.closest(".option")
        if (!option) return
        this._highlightIndex = [...this.optionElements].indexOf(option)
        this.toggleOption(option)
        this.setHighlight(this._highlightIndex)
        this.search.focus()
    }

    // A click (or Enter, Space) on a tab moves focus into its panel
    handleTabClick(event) {
        const tab = event.target.closest("[role='tab']")
        if (!tab) return
        this.showTab(tab.dataset.tab)
        this.focusTargetOf(tab.dataset.tab)?.focus()
    }

    // No key reaches the table while the popover is open. Tab cycles through the stops; an Escape
    // that no stop handled closes, with focus back to the input
    handlePopoverKeydown(event) {
        event.stopPropagation()
        if (event.key === "Tab") {
            event.preventDefault()
            this.cycleFocus(event.shiftKey ? -1 : 1)
        } else if (event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault()
            this.closeList()
        }
    }

    // Arrows switch the tab at once (automatic activation); ↓ goes into the panel
    handleTabListKeydown(event) {
        switch (event.key) {
            case "ArrowLeft":
            case "ArrowRight": {
                const tabs = [...this.tabs]
                const step = event.key === "ArrowRight" ? 1 : -1
                const next = tabs[(tabs.indexOf(this.selectedTab) + step + tabs.length) % tabs.length]
                this.showTab(next.dataset.tab)
                next.focus()
                break
            }
            case "ArrowDown":
                this.focusTargetOf(this.activeTab).focus()
                break
            case "ArrowUp":
                break
            default:
                return
        }
        event.preventDefault()
    }

    // ↑ back to the editor; Enter and Space toggle natively
    handleSummaryKeydown(event) {
        if (event.key === "ArrowUp") {
            event.preventDefault()
            this.editor.focus()
        } else if (event.key === "ArrowDown") {
            event.preventDefault()
        }
    }

    // Live, like typing in the input. Newlines become spaces: the input cannot hold them
    handleEditorInput() {
        const { selectionStart, selectionEnd } = this.editor
        if (this.editor.value.includes("\n")) {
            this.editor.value = this.editor.value.replaceAll("\n", " ")
            this.editor.setSelectionRange(selectionStart, selectionEnd)
        }
        this.value = this.editor.value
        this.dispatchFilterEvent(this.value)
    }

    // Enter and Escape close and keep the expression (Escape does not clear here: one key should
    // not wipe a long expression). ↑ with the caret at the start goes to the tabs, ↓ with the caret
    // at the end to the syntax; elsewhere the arrows move the caret. The first visual line cannot
    // be detected reliably with wrapped text, so from the middle of it ↑ takes two presses
    handleEditorKeydown(event) {
        const { selectionStart, selectionEnd, value } = this.editor
        const collapsed = selectionStart === selectionEnd
        switch (event.key) {
            case "Enter":
            case "Escape":
                this.closeList()
                break
            case "ArrowUp":
                if (!collapsed || selectionStart !== 0) return
                this.selectedTab.focus()
                break
            case "ArrowDown":
                if (!collapsed || selectionEnd !== value.length) return
                this.summary.focus()
                break
            default:
                return
        }
        event.preventDefault()
    }

    // A hovered option moves away from the pointer; a highlighted one keeps its tooltip (anchored)
    handleListScroll() {
        if (this.optionTooltip.source === "pointer") this.optionTooltip.hide()
    }

    // A new order is a new layout, like a new search; the highlight starts again from the search
    handleOrderChange() {
        this.optionOrder = this.order.value
        this._highlightIndex = -1
        this.layoutOptions()
        this.renderOptions()
    }

    handleSearchInput() {
        this._highlightIndex = -1
        this.layoutOptions()
        this.renderOptions()
    }

    // Focus stays in the search; the list uses a highlight. ↑ without a highlight goes to the tabs
    handleSearchKeydown(event) {
        const last = this.optionElements.length - 1
        switch (event.key) {
            case "ArrowDown":
                this.setHighlight(Math.min(this._highlightIndex + 1, last))
                break
            case "ArrowUp":
                if (this._highlightIndex < 0) {
                    this.selectedTab.focus()
                    break
                }
                this.setHighlight(this._highlightIndex - 1)
                break
            case " ":
                if (this._highlightIndex < 0) return   // a space in the search
                this.toggleOption(this.optionElements[this._highlightIndex])
                break
            case "Escape":
                if (!this.search.value) {
                    this.closeList()
                    break
                }
                this.search.value = ""
                this.handleSearchInput()
                break
            case "Enter":
                this.closeList()
                break
            default:
                return
        }
        event.preventDefault()
    }
}

customElements.define("filter-combo", FilterCombo)
