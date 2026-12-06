// Cell layout modes: "no-wrap" (columns as wide as their widest value),
// "wrap" (text columns as wide as their header and values up to a floor, longer values on several lines) and
// "truncate" (text columns as wide as their header, longer values cut off with an ellipsis).
// Text columns are the truncatable ones: they wrap in wrap mode. Automatic widths are capped
// (ColumnSizer.autoWidth): text values past the cap are cut off in no-wrap mode too.

// Values of these dtypes keep their full width: a cut-off number or date reads as a different value
export const UNTRUNCATED_DTYPES = ["int", "float", "date", "datetime"]

export function isTruncatable(dtype) {
    return !UNTRUNCATED_DTYPES.includes(dtype)
}

// Data cells whose values are cut off in truncate mode
export const TRUNCATABLE_CELLS =
    `td:not(${UNTRUNCATED_DTYPES.map(dtype => `[data-dtype="${dtype}"]`).join(", ")})`
