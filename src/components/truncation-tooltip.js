// Shows the full text of an element that is cut off (ellipsis) after a short hover.
// One popover per host shadow root (.truncation-tooltip, styled by tooltipSheet), anchored to the
// hovered element. Anchor names are scoped to a shadow root, so every host uses the same name.
// Visual only (aria-hidden): the element itself still holds the full text for screen readers.
// targets: selector for the elements that can be cut off; isActiveFor(target): whether one can be now.
export class TruncationTooltip {
    constructor(host, { targets, isActiveFor = () => true, delay = 400 }) {
        this.host = host
        this.targets = targets
        this.isActiveFor = isActiveFor
        this.delay = delay
        this._target = null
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

    // MARK: get/set
    get element() {
        return this.host.shadowRoot.querySelector(".truncation-tooltip")
    }

    get isOpen() {
        return this.element?.matches(":popover-open") ?? false
    }

    // MARK: show/hide
    // Only when the text is actually cut off, and only while the target is still rendered.
    // Escape is listened for only while the tooltip shows (capture: it closes the tooltip before
    // it reaches anything else, e.g. clear filters or close a list)
    show(target) {
        const tooltip = this.element
        if (!tooltip || !target.isConnected || target.scrollWidth <= target.clientWidth) return
        tooltip.textContent = target.textContent
        target.style.setProperty("anchor-name", "--truncation-tooltip")
        tooltip.showPopover()
        document.addEventListener("keydown", this.handleKeydown, true)
    }

    // Also called by the host when its targets are replaced or scroll away
    hide() {
        clearTimeout(this._timer)
        this._timer = null
        this._target?.style.removeProperty("anchor-name")
        this._target = null
        document.removeEventListener("keydown", this.handleKeydown, true)
        if (this.isOpen) this.element.hidePopover()
    }

    // MARK: handlers
    handlePointerOver(event) {
        const target = event.target.closest(this.targets)
        if (target === this._target) return

        this.hide()
        if (!target || !this.isActiveFor(target)) return

        this._target = target
        this._timer = setTimeout(() => this.show(target), this.delay)
    }

    handlePointerOut(event) {
        if (this._target && !this._target.contains(event.relatedTarget)) this.hide()
    }

    handleKeydown(event) {
        if (event.key !== "Escape" || !this.isOpen) return
        this.hide()
        event.preventDefault()
        event.stopPropagation()
    }
}
