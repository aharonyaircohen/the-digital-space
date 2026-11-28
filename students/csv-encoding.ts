import { StudentInputError } from './enroll.ts'

export function decodeStudentCsv(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  try {
    return {text: new TextDecoder('utf-8', {fatal:true}).decode(view), encoding: 'UTF-8'}
  } catch {
    if (view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) throw new StudentInputError('קובץ UTF-8 לא תקין.')
    try { return {text: new TextDecoder('windows-1255', {fatal:true}).decode(view), encoding: 'Windows-1255'} }
    catch { throw new StudentInputError('יש לייצא בקידוד UTF-8 או Windows-1255.') }
  }
}
