import test from 'node:test'
import assert from 'node:assert/strict'
import {Window} from 'happy-dom'
import {articleHTML} from '../site/articles.ts'

const headers = ['שם', 'תיאור <em>ארוך</em>', 'ערך &quot;מקורי&quot;', 'מידע &amp; הסבר']
const table = `<table dir="rtl"><thead><tr>${headers.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${Array.from({length: 11}, (_, i) => `<tr><td>${i}</td><td>תוכן בעברית</td><td>https://example.test/${'x'.repeat(100)}</td><td><strong>מלא</strong><br>נוסף</td></tr>`).join('')}</tbody></table>`

test('four-column tables retain all text and semantic headers with escaped mobile labels', () => {
  const w = new Window()
  try {
    w.document.body.innerHTML = table
    const original = w.document.querySelector('table').textContent
    w.document.body.innerHTML = articleHTML(table)
    const result = w.document.querySelector('table')
    assert.equal(result.className, 'article-table-fit')
    assert.equal(result.getAttribute('role'), 'table')
    assert.equal(result.getAttribute('dir'), 'rtl')
    assert.equal(result.textContent, original)
    assert.equal(result.querySelectorAll('tr').length, 12)
    const labels = [...result.querySelectorAll('thead th')].map(th => th.textContent.replace(/\s+/g, ' ').trim())
    assert.equal(result.querySelectorAll('thead th[scope=col][role=columnheader]').length, 4)
    for (const row of result.querySelectorAll('tbody tr')) {
      assert.deepEqual([...row.children].map(c => c.getAttribute('data-label')), labels)
      assert.equal(row.querySelectorAll('[role=cell]').length, 4)
    }
  } finally {w.happyDOM.abort()}
})

test('complex, headerless and non-four-column tables retain the scroll fallback', () => {
  for (const source of [table.replace('<td>0</td>', '<td colspan="2">0</td>'), table.replace('<td>0</td>', '<td rowspan="2">0</td>'), '<table><tr><td>A</td><td>B</td></tr></table>', table.replaceAll('<th scope="col">', '<td>').replaceAll('</th>', '</td>')]) {
    const html = articleHTML(source)
    assert.ok(html.includes('article-table-scroll'))
    assert.ok(!html.includes('article-table-fit'))
    assert.ok(!html.includes('data-label='))
  }
})

test('header labels cannot inject markup or attributes', () => {
  const html = articleHTML(table.replace('שם', 'שם &quot; onmouseover=&quot;bad &lt;img src=x&gt;'))
  const w = new Window()
  try {
    w.document.body.innerHTML = html
    assert.equal(w.document.querySelectorAll('[onmouseover],img').length, 0)
    assert.match(w.document.querySelector('tbody td').getAttribute('data-label'), /onmouseover="bad/)
  } finally {w.happyDOM.abort()}
})


test('ambiguous and explicit non-column header scopes keep their original associations', () => {
  const secondHeader = '<tr><th scope="col">A2</th><th scope="col">B2</th><th scope="col">C2</th><th scope="col">D2</th></tr>'
  for (const source of [
    table.replaceAll('scope="col"', 'scope="row"'),
    table.replaceAll('scope="col"', 'scope="rowgroup"'),
    table.replace('</thead>', secondHeader + '</thead>'),
    table.replace('<td>0</td>', '<th scope="col">0</th>'),
  ]) {
    const html = articleHTML(source)
    assert.ok(!html.includes('article-table-fit'))
    assert.ok(!html.includes('data-label='))
    const w = new Window()
    try {
      w.document.body.innerHTML = source
      const scopes = [...w.document.querySelectorAll('th')].map(th => th.getAttribute('scope'))
      w.document.body.innerHTML = html
      assert.deepEqual([...w.document.querySelectorAll('th')].map(th => th.getAttribute('scope')), scopes)
    } finally {w.happyDOM.abort()}
  }
})

test('a single row header in the first body column retains its scope and role', () => {
  const w = new Window()
  try {
    w.document.body.innerHTML = articleHTML(table.replace('<td>0</td>', '<th scope="row">0</th>'))
    assert.ok(w.document.querySelector('.article-table-fit'))
    const th = w.document.querySelector('tbody th')
    assert.equal(th.getAttribute('scope'), 'row')
    assert.equal(th.getAttribute('role'), 'rowheader')
    assert.equal(th.dataset.label, 'שם')
  } finally {w.happyDOM.abort()}
})
