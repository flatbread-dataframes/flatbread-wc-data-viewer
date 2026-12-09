import { Tooltip } from "./tooltip.js"

// Extra text for an element, from its data-hint attribute; the element shows that it has a hint
// (e.g. a dotted underline). Hover only: the hint is not available from the keyboard
export class HintTooltip extends Tooltip {
    canShow(target) {
        return Boolean(target.dataset.hint)
    }

    textFor(target) {
        return target.dataset.hint
    }
}
