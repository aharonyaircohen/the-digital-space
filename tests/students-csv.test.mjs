import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeStudentCsv, readStudentCsv, studentCsvRows } from '../students/csv.ts'

const header = 'שם,אימייל,קורסים,הסכמה,טלפון,מזהה'
const mapping = {name: 0, email: 1, courses: 2, marketingConsent: 3, phone: 4, smooveId: 5}
const courses = new Map([['2', 2], ['intro', 7]])

test('accepts UTF-8 BOM and Hebrew, quoted commas, and semicolon lists of slugs and IDs', () => {
  for (const bom of ['', '\uFEFF']) {
    const csv = bom + header + '\r\n"נועה, לוי", LEARNER@example.com , Intro ; 2 ;intro ,כן,+972501234567,s1\r\n'
    assert.equal(readStudentCsv(csv).columns[0], 'שם')
    assert.deepEqual(studentCsvRows(csv, mapping, courses), [{row: 2, input: {
      email: 'learner@example.com', name: 'נועה, לוי', courseIds: [2, 7], source: 'csv_import',
      marketingConsent: true, phone: '+972501234567', externalIds: {smooveId: 's1'},
    }}])
  }
})

test('reports each invalid row including width, courses, consent, email and duplicates', () => {
  const csv = [header, 'נועה,nope,2,כן,,', 'נועה,n@example.com,missing,כן,,', 'נועה,n@example.com,2,?', 'נועה,n@example.com,2,maybe,,',
    'נועה,n@example.com,2,לא,,', 'נועה, N@example.com ,2,לא,,'].join('\n')
  const rows = studentCsvRows(csv, mapping, courses)
  assert.deepEqual(rows.map(row => 'error' in row), [true, true, true, true, false, true])
  assert.equal(rows[4].input.marketingConsent, false)
  assert.throws(() => studentCsvRows(csv, {...mapping, name: 1}, courses), /עמודה נפרדת/)
  assert.throws(() => readStudentCsv(header + '\n"unclosed'), /מבנה CSV/)
})

test('rejects over 5,000 rows and exports a BOM with formula-safe quoted cells', () => {
  assert.equal(readStudentCsv('a,b\n' + 'x,y\n'.repeat(5000)).rows.length, 5000)
  assert.throws(() => readStudentCsv('a,b\n' + 'x,y\n'.repeat(5001)), /5,000/)
  assert.equal(encodeStudentCsv(['שם', 'הערה'], [['נועה', '=1+1'], ['"דנה"', '  @also']]),
    '\uFEFF"שם","הערה"\r\n"נועה","\'=1+1"\r\n"""דנה""","\'  @also"\r\n')
})

test('exports signed and fractional numbers while escaping learner text', () => {
  assert.equal(encodeStudentCsv(['שינוי', 'ממוצע', 'תשובה'], [[-1, 0.5, '=cmd']]),
    "\uFEFF\"שינוי\",\"ממוצע\",\"תשובה\"\r\n-1,0.5,\"'=cmd\"\r\n")
})
