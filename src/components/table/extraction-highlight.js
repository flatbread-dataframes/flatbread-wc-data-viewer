// While Shift or Ctrl/Cmd is held, highlights what a click would send: the row (row-data), or the
// column or index level (column-data). The target comes from ClickHandler.extractionTarget, which
// the click itself uses, so the highlight and the event cannot disagree.
export class ExtractionHighlight {
    constructor(dataTable) {
        this.dataTable = dataTable
        // The element under the pointer; null while the pointer is outside the table
        this._element = null
        this._modifiers = { row: false, column: false }

        this.handlePointerOver = this.handlePointerOver.bind(this)
        this.handlePointerLeave = this.handlePointerLeave.bind(this)
        this.handleModifierKey = this.handleModifierKey.bind(this)
        this.handleWindowBlur = this.handleWindowBlur.bind(this)
    }

    // The keys on the window: the table need not have focus while the pointer is over it.
    // blur: a key released while the window has no focus sends no keyup
    addEventListeners() {
        this.dataTable.shadowRoot.addEventListener("pointerover", this.handlePointerOver)
        this.dataTable.addEventListener("pointerleave", this.handlePointerLeave)
        window.addEventListener("keydown", this.handleModifierKey)
        window.addEventListener("keyup", this.handleModifierKey)
        window.addEventListener("blur", this.handleWindowBlur)
    }

    removeEventListeners() {
        this.dataTable.shadowRoot.removeEventListener("pointerover", this.handlePointerOver)
        this.dataTable.removeEventListener("pointerleave", this.handlePointerLeave)
        window.removeEventListener("keydown", this.handleModifierKey)
        window.removeEventListener("keyup", this.handleModifierKey)
        window.removeEventListener("blur", this.handleWindowBlur)
        this._element = null
        this.update()
    }

    // MARK: get/set
    get clickHandler() {
        return this.dataTable.clickHandler
    }

    // MARK: update
    // A row rebuild (window, render) can remove the element under a pointer that has not moved;
    // nothing is highlighted then until the next pointerover
    update() {
        const target = this._element?.isConnected
            ? this.clickHandler.extractionTarget(this._element, this._modifiers)
            : null
        this.dataTable.highlightExtraction(target)
    }

    // MARK: handlers
    // Pointer events carry the modifiers too: this picks up a key pressed while the window had no focus
    handlePointerOver(event) {
        this._element = event.target
        this._modifiers = this.clickHandler.modifiersOf(event)
        this.update()
    }

    handlePointerLeave() {
        this._element = null
        this.update()
    }

    handleModifierKey(event) {
        this._modifiers = this.clickHandler.modifiersOf(event)
        this.update()
    }

    handleWindowBlur() {
        this._modifiers = { row: false, column: false }
        this.update()
    }
}
