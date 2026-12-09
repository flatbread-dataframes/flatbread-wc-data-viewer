// A tooltip shown after a short hover, anchored to the hovered element. Subclasses decide whether a target
// gets one (canShow) and what it says (textFor).
// One popover per host shadow root (.tooltip, styled by tooltipSheet), anchored to the hovered element.
// Anchor names are scoped to a shadow root, so every host uses the same name; a host therefore uses one
// kind of tooltip. Long text scrolls: the pointer can move onto a pointer tooltip, which keeps it open.
// The host renders it with Tooltip.markup.
// Visual only (aria-hidden): what it shows must also be available to screen readers some other way.
// targets: selector for the elements that can get a tooltip; isActiveFor(target): whether one can now,
// checked before the delay (canShow is checked after it, so it can measure the layout).
// Two sources: the pointer (hover), and the keyboard (showForKeyboard, for a highlight that moves
// without focus, as in a list). Both wait the delay, so moving quickly does not flash tooltips.
export class Tooltip {
    constructor(host, { targets, isActiveFor = () => true, delay = 400 }) {
        this.host = host
        this.targets = targets
        this.isActiveFor = isActiveFor
        this.delay = delay
        this._target = null
        this._source = null     // "pointer" | "keyboard" while a tooltip shows or is about to
        this._timer = null

        this.handlePointerOver = this.handlePointerOver.bind(this)
        this.handlePointerOut = this.handlePointerOut.bind(this)
        this.handleKeydown = this.handleKeydown.bind(this)
    }

    addEventListeners() {
        this.host.shadowRoot.addEventListener("pointerover", this.handlePointerOver)
        this.host.shadowRoot.addEventListener("pointerout", this.handlePointerOut)
    }

    removeEventListeners() {
        this.host.shadowRoot.removeEventListener("pointerover", this.handlePointerOver)
        this.host.shadowRoot.removeEventListener("pointerout", this.handlePointerOut)
        this.hide()
    }

    static markup = `<div class="tooltip" popover="manual" aria-hidden="true"><div class="text"></div></div>`

    // MARK: get/set
    get element() {
        return this.host.shadowRoot.querySelector(".tooltip")
    }

    get textElement() {
        return this.element?.querySelector(".text")
    }

    get isOpen() {
        return this.element?.matches(":popover-open") ?? false
    }

    get source() {
        return this._source
    }

    // MARK: show/hide
    // The highlighted element (null: none) gets the tooltip after the delay; a keyboard tooltip
    // leaves Escape alone, since that key acts on the highlight's own list (clear a search, close)
    showForKeyboard(target) {
        if (target === this._target) return
        if (!target?.matches(this.targets) || !this.isActiveFor(target)) {
            if (this._source === "keyboard") this.hide()
            return
        }
        this.schedule(target, "keyboard")
    }

    schedule(target, source) {
        this.hide()
        this._target = target
        this._source = source
        this._timer = setTimeout(() => this.show(target), this.delay)
    }

    // Only while the target is still rendered, and when the subclass agrees.
    // For the pointer, Escape is listened for while the tooltip shows (capture: it closes the
    // tooltip before it reaches anything else, e.g. clear filters or close a list)
    show(target) {
        const tooltip = this.element
        if (!tooltip || !target.isConnected || !this.canShow(target)) return
        this.textElement.textContent = this.textFor(target)
        this.textElement.scrollTop = 0
        target.style.setProperty("anchor-name", "--tooltip")
        tooltip.showPopover()
        if (this._source === "pointer") document.addEventListener("keydown", this.handleKeydown, true)
    }

    // Whether the target gets its tooltip, after the delay
    canShow(target) {
        return true
    }

    textFor(target) {
        return target.textContent
    }

    // Also called by the host when its targets are replaced or scroll away
    hide() {
        clearTimeout(this._timer)
        this._timer = null
        this._target?.style.removeProperty("anchor-name")
        this._target = null
        this._source = null
        document.removeEventListener("keydown", this.handleKeydown, true)
        if (this.isOpen) this.element.hidePopover()
    }

    // MARK: handlers
    // Moving the pointer elsewhere leaves a keyboard tooltip alone; onto a target, it takes over.
    // Onto a pointer tooltip, it stays: its text can be scrolled and selected.
    handlePointerOver(event) {
        if (this._source === "pointer" && this.element.contains(event.target)) return
        const target = event.target.closest(this.targets)
        if (target === this._target) return

        if (this._source === "pointer") this.hide()
        if (!target || !this.isActiveFor(target)) return

        this.schedule(target, "pointer")
    }

    // Between the target and its tooltip (either way) the tooltip stays
    handlePointerOut(event) {
        if (this._source !== "pointer") return
        const to = event.relatedTarget
        if (!this._target.contains(to) && !this.element.contains(to)) this.hide()
    }

    handleKeydown(event) {
        if (event.key !== "Escape" || !this.isOpen) return
        this.hide()
        event.preventDefault()
        event.stopPropagation()
    }
}
