import {journeySeedCopy} from '../site/journey.ts'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import test from 'node:test'
import {pathToFileURL} from 'node:url'
import {coursePageHref, helpEmail} from '../app/(learner)/_components/auth-notices.ts'
import {screeningPath, screeningStopPath} from '../landing/screening-config.ts'
import {verifyScreeningToken} from '../landing/screening-token.ts'
import {consentPath, landingPath} from '../landing/site.ts'

// Synthetic config, secret, questions and requests only. No real course,
// legal, learner or production data.
const version = 'synthetic-test-v1'
const secret = 'synthetic-payload-secret-for-tests-only'
const config = {
  version,
  draft: false,
  intro: 'פתיחה סינתטית לבדיקה בלבד.',
  questions: [1, 2, 3].map((n) => ({id: `q${n}`, text: `שאלת בדיקה ${n}`})),
  stopTitle: 'כותרת עצירה סינתטית',
  stopBody: 'גוף עצירה סינתטי לבדיקה בלבד.',
}
const baseEnv = {NODE_ENV: 'test', REGISTRATION_OPEN: 'true', SCREENING_ENABLED: undefined, SCREENING_CONFIG_JSON: undefined, PAYLOAD_SECRET: undefined}
const enabledEnv = {...baseEnv, SCREENING_ENABLED: 'true', SCREENING_CONFIG_JSON: JSON.stringify(config), PAYLOAD_SECRET: secret}
const now = () => Math.floor(Date.now() / 1000) + 2

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
let moduleCounter = 0
const moduleUrl = (source) => 'data:text/javascript;base64,'
  + Buffer.from(`${source}\n// module ${++moduleCounter}`).toString('base64')

function replaceSpecifier(source, specifier, url) {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(['"])${escaped}\\1`, 'g')
  assert.ok(source.match(pattern), `source should still import ${specifier}`)
  return source.replace(pattern, `'${url}'`)
}

async function loadTs(path, replacements) {
  const ts = await import('typescript')
    let source = read(path).replace(/^import .*GenericScreening.*$/mg, 'const GenericScreening = () => {throw Error("unexpected migrated screening")}; const GenericScreeningStop = GenericScreening').replace(/^import .*genericScreeningPost.*$/mg, 'const genericScreeningPost = () => {throw Error("unexpected migrated screening")}').replace(/^import .*GenericConsent.*$/mg, 'const GenericConsent = () => {throw Error("unexpected migrated consent")}').replace(/^import .*genericConsentPost.*$/mg, 'const genericConsentPost = () => {throw Error("unexpected migrated checkout")}').replace(/^import \{legacyOffering\} from .*$/mg, 'const legacyOffering = async () => null').replace(/^import \{legacyCheckoutIsActive\} from .*$/m, 'const legacyCheckoutIsActive = async () => true')
