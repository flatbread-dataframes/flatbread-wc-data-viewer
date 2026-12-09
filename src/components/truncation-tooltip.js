import { Tooltip } from "./tooltip.js"

// The full text of an element that is cut off (ellipsis). The element itself holds that text,
// so screen readers have it without the tooltip
export class TruncationTooltip extends Tooltip {
    canShow(target) {
        return target.scrollWidth > target.clientWidth
    }
}
