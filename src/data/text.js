// The text of a value: scalars as String gives them; lists and objects in brackets, nested values
// included, their items joined with `separator`. Strings inside are not quoted, so ["a, b"] and
// ["a", "b"] read the same; an empty list reads [], unlike null.
// With the defaults this is the text filters and sorting compare: independent of display options.
export function toText(value, { separator = ", ", naRep = "null" } = {}) {
    const text = value => {
        if (value == null) return naRep
        if (typeof value !== "object") return String(value)
        if (value instanceof Date) return value.toISOString()
        if (Array.isArray(value)) return `[${value.map(text).join(separator)}]`
        return `{${Object.entries(value).map(([key, item]) => `${key}: ${text(item)}`).join(separator)}}`
    }
    return text(value)
}
