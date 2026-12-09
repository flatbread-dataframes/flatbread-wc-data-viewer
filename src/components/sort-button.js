export class SortButton extends HTMLElement {
    static get observedAttributes() {
        return ["sort-state", "sort-priority"]
    }

    constructor() {
        super()
        this.handleClick = this.handleClick.bind(this)
        this.handleKeydown = this.handleKeydown.bind(this)
        this._sortState = "none"
        this._sortPriority = 0
    }

    connectedCallback() {
        this.render()
        this.addEventListeners()
    }

    disconnectedCallback() {
        this.removeEventListeners()
    }

    render() {
        this.innerHTML = `<button tabindex="-1"><span>▲</span></button>`
        this.updateMarker()
    }

    addEventListeners() {
        this.button.addEventListener("click", this.handleClick)
        this.button.addEventListener("keydown", this.handleKeydown)
    }

    removeEventListeners() {
        this.button.removeEventListener("click", this.handleClick)
        this.button.removeEventListener("keydown", this.handleKeydown)
    }

    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue) return
        if (name === "sort-state") {
            this._sortState = newValue ?? "none"
            this.updateMarker()
        } else if (name === "sort-priority") {
            this._sortPriority = Number(newValue ?? 0)
        }
    }

    // MARK: handlers
    // Shift: change only this level of a sort on several levels
    handleClick(event) {
        this.cycleSort(event.shiftKey)
    }

    // Escape removes only this level. Shift+Enter and Shift+Space are handled here: a click from the keyboard
    // is not relied on to carry shiftKey
    handleKeydown(event) {
        if (event.key === "Escape" && this._sortState !== "none") {
            event.preventDefault()
            event.stopPropagation()
            this.setSortAndNotify("none", true)
        } else if (event.shiftKey && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault()
            this.cycleSort(true)
        }
    }

    // MARK: sort
    cycleSort(multi = false) {
        const next = { none: "asc", asc: "desc", desc: "none" }[this._sortState] ?? "asc"
        this.setSortAndNotify(next, multi)
    }

    // Composed: handled by the viewer, which writes the state back to every sort button.
    // multi: change only this key's level instead of replacing the sort
    setSortAndNotify(sortState, multi = false) {
        this.sortState = sortState
        this.dispatchEvent(new CustomEvent("sort-change", {
            detail: { key: this.dataset.key, direction: sortState, multi },
            bubbles: true,
            composed: true
        }))
    }

    updateMarker() {
        const span = this.querySelector("span")
        if (!span) return
        span.textContent = this._sortState === "desc" ? "▼" : "▲"
    }

    // MARK: public API
    get button() {
        return this.querySelector("button")
    }

    get sortState() {
        return this._sortState
    }

    set sortState(value) {
        const valid = ["none", "asc", "desc"]
        if (!valid.includes(value)) return
        this._sortState = value
        this.setAttribute("sort-state", value)
        this.updateMarker()
    }

    get sortPriority() {
        return this._sortPriority
    }

    // 1-based position of this key's level in the sort; 0 (not sorted) removes the attribute. Whether the
    // number shows is up to the table's stylesheet
    set sortPriority(value) {
        if (!Number.isInteger(value) || value < 0) return
        this._sortPriority = value
        if (value) this.setAttribute("sort-priority", value)
        else this.removeAttribute("sort-priority")
    }
}

customElements.define("sort-button", SortButton)
