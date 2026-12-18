// Input is already sanitized HTML. Only rectangular four-column tables with an
// explicit header row can be stacked without guessing header/cell associations.
export function responsiveArticleTables(html: string) {
  return html.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/g, (table, attributes: string, body: string) => {
    if (/<table\b|\b(?:colspan|rowspan)=/i.test(body)) return table
    const rows = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
    const cells = rows.map(row => [...row[1].matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/g)])
    if (cells.length < 2 || cells.some(row => row.length !== 4) || cells[0].some(cell => cell[1] !== 'th')) return table
    const labels = cells[0].map(cell => cell[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
    if (labels.some(label => !label)) return table
    let rowIndex = 0
    const labelled = body.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g, (_, attrs: string, content: string) => {
      const header = rowIndex++ === 0
      let column = 0
      return `<tr${attrs} role="row">` + content.replace(/<(th|td)\b([^>]*)>/g, (_, tag: string, cellAttrs: string) => {
        const label = labels[column++].replace(/"/g, '&quot;')
        return header ? `<${tag}${cellAttrs.replace(/\s+scope="[^"]*"/g, '')} scope="col" role="columnheader">`
          : `<${tag}${cellAttrs} data-label="${label}" role="${tag === 'th' ? 'rowheader' : 'cell'}">`
      }) + '</tr>'
    })
    return `<table${attributes} class="article-table-fit" role="table">${labelled}</table>`
  })
}
