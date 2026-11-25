// Standard single-page PDF with a catalogue, page tree, font and xref table.
// Adapted from the Python proof's QA fixture; contains no customer material.
export function minimalPDF() {
  const stream = 'BT /F1 12 Tf 18 42 Td (Course attachment QA) Tj ET\n'
  const entries = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 60] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (const [index, entry] of entries.entries()) {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n')
    pdf += (index + 1) + ' 0 obj\n' + entry + '\nendobj\n'
  }
  const position = pdf.length
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.join('')
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + position + '\n%%EOF\n'
  return new Blob([pdf], {type: 'application/pdf'})
}
