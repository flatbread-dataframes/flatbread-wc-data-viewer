// One choice from a short list, styled like the filter value list: a button that shows the chosen label
// and opens a listbox. Focus stays on the button; the list uses a highlight (aria-activedescendant).
// The list is a manual popover, like the truncation tooltip: it takes no part in the light dismiss of an
// auto popover around it (filter-combo's), and closes itself on a choice, on Escape and when focus leaves.
// placeholder: the text on the button while the value matches no option; it is not in the list
class OptionSelect extends HTMLElement {
    static _instanceCount = 0

    static get observedAttributes() {
        return ["label", "placeholder"]
    }

    constructor() {
        super()
        // delegatesFocus: focusing the element focuses its button, and the element matches :focus
        this.attachShadow({ mode: "open", delegatesFocus: true })
        this._anchorName = `--os-${OptionSelect._instanceCount++}`
        this._options = []            // [{ value, label }]
        this._value = null
        this._highlightIndex = -1

        this.handleButtonClick = this.handleButtonClick.bind(this)
        this.handleButtonKeydown = this.handleButtonKeydown.bind(this)
        this.handleFocusout = this.handleFocusout.bind(this)
        this.handleListPointerdown = this.handleListPointerdown.bind(this)
        this.handleListPointerover = this.handleListPointerover.bind(this)
        this.handleListClick = this.handleListClick.bind(this)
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
        if (name === "label") this.button?.setAttribute("aria-label", newValue ?? "")
        else this.renderValue()
    }

    addEventListeners() {
        this.button.addEventListener("click", this.handleButtonClick)
        this.button.addEventListener("keydown", this.handleButtonKeydown)
        this.button.addEventListener("focusout", this.handleFocusout)
        this.list.addEventListener("pointerdown", this.handleListPointerdown)
        this.list.addEventListener("pointerover", this.handleListPointerover)
        this.list.addEventListener("click", this.handleListClick)
    }

    removeEventListeners() {
        this.button.removeEventListener("click", this.handleButtonClick)
        this.button.removeEventListener("keydown", this.handleButtonKeydown)
        this.button.removeEventListener("focusout", this.handleFocusout)
        this.list.removeEventListener("pointerdown", this.handleListPointerdown)
        this.list.removeEventListener("pointerover", this.handleListPointerover)
        this.list.removeEventListener("click", this.handleListClick)
    }

    // MARK: get/set
    get button() {
        return this.shadowRoot.querySelector("button")
    }

    get list() {
        return this.shadowRoot.querySelector(".list")
    }

    get optionElements() {
        return this.list?.querySelectorAll(".option") ?? []
    }

    get isOpen() {
        return this.list?.matches(":popover-open") ?? false
    }

    get options() {
        return this._options
    }

    set options(options) {
        this._options = options
        this.renderOptions()
    }

    // Setting the value fires no change event, like a native select
    get value() {
        return this._value
    }

    set value(value) {
        this._value = value
        this.renderValue()
    }

    get selectedIndex() {
        return this._options.findIndex(option => option.value === this._value)
    }

    // MARK: open/close
    open() {
        if (this.isOpen || !this._options.length) return
        this.list.showPopover()
        this.button.ariaExpanded = "true"
        this.setHighlight(Math.max(this.selectedIndex, 0))
    }

    close() {
        if (!this.isOpen) return
        this.list.hidePopover()
        this.button.ariaExpanded = "false"
        this.setHighlight(-1)
    }

    // Closes; a different value is set and announced with a change event
    choose(index) {
        const option = this._options[index]
        this.close()
        if (!option || option.value === this._value) return
        this.value = option.value
        this.dispatchEvent(new Event("change", { bubbles: true }))
    }

    setHighlight(index) {
        this._highlightIndex = index
        this.optionElements.forEach((option, i) => option.classList.toggle("highlighted", i === index))
        const highlighted = this.optionElements[index]
        if (highlighted) this.button.setAttribute("aria-activedescendant", highlighted.id)
        else this.button.removeAttribute("aria-activedescendant")
    }

    // MARK: render
    render() {
        this.shadowRoot.innerHTML = `
            <style>
                :host {
                    display: inline-flex;
                }
                button {
                    anchor-name: ${this._anchorName};
                    display: flex;
                    flex: 1;
                    align-items: center;
                    gap: 4px;
                    padding: 0 6px;
                    border: none;
                    background: transparent;
                    color: inherit;
                    font: inherit;
                    white-space: nowrap;
                    cursor: pointer;
                }
                /* the host shows focus (it matches :focus through delegatesFocus) */
                button:focus {
                    outline: none;
                }
                .text.placeholder {
                    opacity: 0.6;
                    font-style: italic;
                }
                .arrow {
                    flex: none;
                    margin-inline-start: auto;
                    font-size: 0.75em;
                    opacity: 0.7;
                }
                .list {
                    position-anchor: ${this._anchorName};
                    inset: auto;
                    top: anchor(bottom);
                    right: anchor(right);
                    position-try-fallbacks: flip-block, flip-inline;
                    box-sizing: border-box;
                    min-width: anchor-size(width);
                    margin: 0;
                    margin-block: 2px;
                    padding: 2px 0;
                    border: 1px solid var(--dv-border);
                    border-radius: 4px;
                    background: var(--dv-bg, white);
                    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
                    color: inherit;
                    font: inherit;
                }
                .option {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                    padding: 4px 8px;
                    white-space: nowrap;
                    cursor: pointer;
                    user-select: none;
                }
                .option.highlighted {
                    background: color-mix(in srgb, var(--focus-color) 20%, var(--dv-bg, white));
                }
                .check {
                    width: 1em;
                    visibility: hidden;
                }
                .option[aria-selected="true"] .check {
                    visibility: visible;
                }
            </style>
            <button type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="list">
                <span class="text"></span>
                <span class="arrow" aria-hidden="true">▾</span>
            </button>
            <div class="list" id="list" role="listbox" popover="manual"></div>
        `
        const label = this.getAttribute("label")
        if (label !== null) this.button.setAttribute("aria-label", label)
        this.renderOptions()
    }

    // Labels through the DOM, not markup
    renderOptions() {
        if (!this.list) return
        this.list.replaceChildren(...this._options.map(({ label }, i) => {
            const option = Object.assign(document.createElement("div"), { className: "option", id: `option-${i}` })
            option.role = "option"
            option.dataset.index = i
            const check = Object.assign(document.createElement("span"), { className: "check", textContent: "✓" })
            check.ariaHidden = "true"
            option.append(check, Object.assign(document.createElement("span"), { textContent: label }))
            return option
        }))
        this.renderValue()
        if (this.isOpen) this.setHighlight(Math.min(this._highlightIndex, this._options.length - 1))
    }

    renderValue() {
        if (!this.button) return
        const text = this.shadowRoot.querySelector(".text")
        const option = this._options[this.selectedIndex]
        text.textContent = option?.label ?? this.getAttribute("placeholder") ?? ""
        text.classList.toggle("placeholder", !option)
        this.optionElements.forEach((option, i) => option.ariaSelected = String(i === this.selectedIndex))
    }

    // MARK: handlers
    handleButtonClick() {
        if (this.isOpen) this.close()
        else this.open()
    }

    // Closed: ↓, ↑, Enter, Space and Alt+↓ open. Open: ↑/↓, Home/End move the highlight; Enter, Space and
    // Alt+↑ choose; Escape closes (default prevented, so a popover around it stays open); Tab closes and
    // lets focus move on
    handleButtonKeydown(event) {
        if (!this.isOpen) {
            if (!["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) return
            event.preventDefault()
            this.open()
            return
        }
        const last = this._options.length - 1
        switch (event.key) {
            case "ArrowDown":
                if (event.altKey) return
                this.setHighlight(Math.min(this._highlightIndex + 1, last))
                break
            case "ArrowUp":
                if (event.altKey) {
                    this.choose(this._highlightIndex)
                    break
                }
                this.setHighlight(Math.max(this._highlightIndex - 1, 0))
                break
            case "Home":
                this.setHighlight(0)
                break
            case "End":
                this.setHighlight(last)
                break
            case "Enter":
            case " ":
                this.choose(this._highlightIndex)
                break
            case "Escape":
                this.close()
                break
            case "Tab":
                this.close()
                return
            default:
                return
        }
        event.preventDefault()
    }

    // Focus left the element (Tab, a click elsewhere, the popover around it closing)
    handleFocusout(event) {
        if (!this.shadowRoot.contains(event.relatedTarget)) this.close()
    }

    // A click on an option keeps focus on the button
    handleListPointerdown(event) {
        event.preventDefault()
    }

    handleListPointerover(event) {
        const option = event.target.closest(".option")
        if (option) this.setHighlight(Number(option.dataset.index))
    }

    handleListClick(event) {
        const option = event.target.closest(".option")
        if (option) this.choose(Number(option.dataset.index))
    }
}

customElements.define("option-select", OptionSelect)
