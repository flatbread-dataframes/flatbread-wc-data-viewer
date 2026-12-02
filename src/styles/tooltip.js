// The full text of a cut-off element (TruncationTooltip), anchored to the hovered element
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
        padding: .25em .5em;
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
        /* never under the pointer, so it cannot take the hover from its target */
        pointer-events: none;
    }
`)

export { tooltipSheet }
