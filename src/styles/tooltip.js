// The full text of a cut-off element (TruncationTooltip), anchored to the hovered element.
// Long text scrolls inside the .text element; the tooltip itself keeps the border and the
// ::before that bridges the gap to its target (an overflowing tooltip would clip it).
const tooltipSheet = new CSSStyleSheet()
tooltipSheet.replaceSync(`
    .truncation-tooltip {
        position-anchor: --truncation-tooltip;
        position-area: block-end span-inline-end;
        /* max-content: a squeezed tooltip would wrap instead of overflowing,
           and only overflow makes it try the other side */
        position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline;
        margin: 0;
        margin-block: .125rem;
        padding: 0;
        width: max-content;
        max-width: min(40em, 90vw);
        border: 1px solid var(--dv-border);
        border-radius: .25em;
        background: var(--dv-bg, white);
        color: inherit;
        font: inherit;
        /* not inherited from a table header */
        font-weight: normal;
        text-align: start;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        overflow: visible;
    }
    /* the pointer can cross the margin to the tooltip without passing over a neighbouring target;
       both block sides, as the tooltip can flip above its target. Behind the text: the text scrolls */
    .truncation-tooltip::before {
        content: "";
        position: absolute;
        inset-block: -.25rem;
        inset-inline: 0;
        z-index: -1;
    }
    .truncation-tooltip .text {
        padding: .25em .5em;
        max-height: min(20lh, 50vh);
        overflow-y: auto;
        overscroll-behavior: contain;
    }
`)

export { tooltipSheet }
