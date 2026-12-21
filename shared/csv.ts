function cell(value: unknown) {
  if (typeof value === 'number') return String(value)
  const raw = value == null ? '' : String(value)
  // Excel and other spreadsheet apps evaluate cells beginning with these characters.
  const safe = typeof value === 'string' && /^[\s\u0000-\u001F\u007F\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(raw) ? "'" + raw : raw
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function encodeCsv(headers: readonly string[], rows: unknown[][]) {
  return '\uFEFF' + [headers, ...rows].map(columns => columns.map(cell).join(',')).join('\r\n') + '\r\n'
}
