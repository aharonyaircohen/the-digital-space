import {landingAsset, landingTitle} from '../../../landing/site.ts'
import {authCopy, safetyNotice} from '../../(learner)/_components/auth-notices.ts'

// Public copy for /emails/unsubscribe. Shared constants come from the landing site and the learner
// auth components so the branded page stays in sync with them; the public footer renders the safety
// line with the period the landing, welcome and consent pages use.
export const unsubscribeCourseName = landingTitle
export const unsubscribeMarkSrc = landingAsset('mark.svg')
export const unsubscribeSafetyLine = `${safetyNotice}.`
export const unsubscribeHelpLabel = authCopy.helpLabel

export const unsubscribeCopy = {
  invalidTitle: 'הקישור אינו תקין או שפג תוקפו',
  invalidBody: 'לא הצלחנו לאשר את קישור ההסרה. אפשר לכתוב אלינו ונסיר אותך.',
  confirmTitle: 'הסרה ממיילי הקורס',
  confirmBody: 'להפסיק לקבל מיילים על הקורס הזה? הגישה לקורס נשארת.',
  confirmButton: 'כן, להסיר אותי',
  successTitle: 'הוסרת ממיילי הקורס',
  successBody: 'לא נשלח לך יותר מייל על הקורס הזה. הגישה לקורס נשארת כרגיל.',
  alreadyTitle: 'כבר הוסרת ממיילי הקורס',
  alreadyBody: 'הכתובת הזו כבר לא מקבלת מיילים על הקורס הזה. הגישה לקורס נשארת כרגיל.',
  errorTitle: 'משהו השתבש',
  errorBody: 'לא הצלחנו להסיר אותך כרגע. נסו שוב מאוחר יותר.',
} as const

export type UnsubscribeCopy = typeof unsubscribeCopy
