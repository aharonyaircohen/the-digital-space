export function mediaDisposition(filename: string) {
  const name = filename.toWellFormed().replace(/[\u0000-\u001f\u007f/\\]/g, '_')
  const fallback = name.replace(/[^A-Za-z0-9 ._-]/g, '_')
  const encoded = encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`
}
