const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }

// Text, numbers and labels from the data, safe to place in markup as text or in a quoted attribute
export function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ENTITIES[char])
}
