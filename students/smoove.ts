import { parseConsent, phoneWarning, readStudentCsv, type CsvRow } from './csv.ts'
import { normalizeStudent, StudentInputError } from './enroll.ts'

const aliases = {
  email: ['email','e-mail','email address','דוא״ל','כתובת דוא״ל','דואל','דואר אלקטרוני','כתובת דואר אלקטרוני','אימייל','כתובת מייל','מייל'],
  first: ['first name','firstname','שם פרטי'],
  last: ['last name','lastname','surname','שם משפחה'],
  phone: ['phone','mobile','cell phone','mobile phone','phone number','טלפון','טלפון נייד','נייד','סלולרי','מספר טלפון'],
  id: ['contact id','contactid','smoove id','smooveid','id','subscriber id','מזהה','מזהה איש קשר','מספר איש קשר',"מס' איש קשר",'מזהה smoove','מזהה סמוב'],
  consent: ['marketing consent','marketingconsent','opt in','opt-in','consent','הסכמה לדיוור','אישור דיוור','מאושר לדיוור'],
  status: ['status','contact status','subscription status','סטטוס','סטטוס איש קשר','מצב דיוור','סטטוס דיוור'],
  blocked: ['blocked','unsubscribed','unsubscribed at','unsubscribe date','blocked at','opt out','opt-out','removed','חסום','חסומים','הוסר','הסרה','הוסר מדיוור','תאריך הסרה','תאריך חסימה','לא פעיל לדיוור'],
  tags: ['lists','list','tags','tag','lists/tags','list names','tag names','רשימות','רשימה','תגיות','תגים','תגית','רשימות/תגיות','רשימות תפוצה'],
} as const
type Key = keyof typeof aliases
export type SmoovePreset = Partial<Record<Key, number>>
const normalized = (value: string) => value.trim().normalize('NFKC').toLowerCase().replace(/[“”"]/g, '״').replace(/\s+/g, ' ')
const splitTags = (value: string) => value.split(/[;,|]/).map(tag => tag.trim()).filter(Boolean)

const headerKey = (value: string) => normalized(value).replace(/_/g, ' ')

export function detectSmoove(columns: string[]): SmoovePreset | null {
  const clean = columns.map(headerKey)
  const preset: SmoovePreset = {}
  for (const [key, values] of Object.entries(aliases)) {
    const index = clean.findIndex(column => (values as readonly string[]).some(value => headerKey(value) === column))
    if (index >= 0) preset[key as Key] = index
  }
  return preset.first !== undefined && preset.email !== undefined && preset.id !== undefined ? preset : null
}

export function inspectSmoove(csv: string) {
  const {columns, rows} = readStudentCsv(csv)
  const preset = detectSmoove(columns)
  if (!preset) return {columns, smoove: null}
  const keys = new Map<string, string>()
  if (preset.tags !== undefined) {
    for (const {record} of rows) {
      for (const tag of splitTags(record[preset.tags] ?? '')) {
        const key = normalized(tag)
        if (!keys.has(key)) keys.set(key, tag)
      }
    }
  }
  return {columns, smoove: {preset, tags: [...keys.values()].sort((a,b) => a.localeCompare(b))}}
}

const optedOut = new Set(['unsubscribed','blocked','opted out','opt-out','removed','bounced','הוסר','הוסר מדיוור','חסום','חסומה','בוטל דיוור','הוסרה מרשימת תפוצה','לא מנוי','inactive'])
const subscribed = new Set(['subscribed','opted in','opt-in','רשום לדיוור','מאושר לדיוור','מנוי'])
const benign = new Set(['false','0','no','לא','active','פעיל','פעילה','unblocked','not blocked',
  'not unsubscribed','לא חסום','לא הוסר', ...subscribed])
const knownOptOut = new Set(['true','1','yes','כן', ...optedOut])

export function smooveRows(csv: string, tagMapping: unknown, courseSlugs: Map<string, number>): CsvRow[] {
  const {columns, rows} = readStudentCsv(csv)
  const preset = detectSmoove(columns)
  if (!preset) throw new StudentInputError('לא נמצאו כותרות ייצוא Smoove מזוהות.')
  if (!Array.isArray(tagMapping) || tagMapping.length > 5000) throw new StudentInputError('מיפוי הרשימות אינו תקין.')
  const mappings = new Map<string, number>()
  const slugs = new Map([...courseSlugs].map(([slug,id]) => [normalized(slug),id]))
  const statusHeaders = new Set(aliases.status.map(headerKey))
  const optOutHeaders = new Set([...statusHeaders, ...aliases.blocked.map(headerKey)])
  const signalColumns = columns.flatMap((header,i) => optOutHeaders.has(headerKey(header)) ? [i] : [])
  for (const entry of tagMapping) {
    const tag = typeof entry?.tag === 'string' ? normalized(entry.tag) : ''
    const slug = typeof entry?.slug === 'string' ? normalized(entry.slug) : ''
    const course = slugs.get(slug)
    if (!tag || tag.length > 300 || !course || mappings.has(tag)) throw new StudentInputError('יש למפות כל תגית לקורס קיים פעם אחת.')
    mappings.set(tag, course)
  }
  const emails = new Set<string>()
  const ids = new Set<string>()
  return rows.map(({record, info}) => {
    const row = info.lines
    try {
      if (record.length !== columns.length) throw new StudentInputError('מספר העמודות בשורה אינו תואם לכותרת.')
      const raw = (key: Key) => preset[key] === undefined ? '' : record[preset[key]!]
      const get = (key: Key) => raw(key).trim()
      const smooveId = get('id')
      if (!smooveId) throw new StudentInputError('חסר מזהה איש קשר של Smoove.')
      const signals = signalColumns.map(index => ({value:normalized(record[index]), isStatus:statusHeaders.has(headerKey(columns[index]))}))
      const optOutSignals = signals.filter(({value}) => value && !benign.has(value))
      const optOut = optOutSignals.length > 0 || optedOut.has(normalized(get('consent')))
      const unrecognized = optOutSignals.some(({value}) => !knownOptOut.has(value))
      const consent = optOut ? false : parseConsent(get('consent')) ??
        (signals.some(({value,isStatus}) => isStatus && subscribed.has(value)) ? true : undefined)
      const tags = splitTags(get('tags')).map(normalized)
      const courseIds = tags.flatMap(tag => mappings.has(tag) ? [mappings.get(tag)!] : [])
      const phone = raw('phone')
      const input = normalizeStudent({email:get('email'), name:[get('first'),get('last')].filter(Boolean).join(' '),
        source:'smoove_import', courseIds, externalIds:{smooveId}, marketingConsent:consent, smooveOptOut:optOut,
        ...(phone.trim() ? {phone} : {})})
      if (emails.has(input.email) || ids.has(smooveId)) throw new StudentInputError('אימייל או מזהה Smoove כפולים בקובץ.')
      emails.add(input.email)
      ids.add(smooveId)
      const warning = [phoneWarning(phone),
        unrecognized ? 'ערך לא מזוהה בעמודת סטטוס, חסימה או הסרה גרם לביטול הסכמה לדיוור.' :
          optOut ? 'סטטוס חסימה או הסרה מבטל הסכמה לדיוור.' : undefined, tags.some(tag => !mappings.has(tag)) ? 'רשימות ללא מיפוי לא יוסיפו הרשמה.' : undefined].filter(Boolean).join(' ')
      return {row, input, ...(warning ? {warning} : {})}
    } catch (error) {
      if (!(error instanceof StudentInputError)) throw error
      return {row, error:error.message}
    }
  })
}
