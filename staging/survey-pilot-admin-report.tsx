import config from '@payload-config'
import { headers } from 'next/headers'
import { getPayload } from 'payload'
import { readNativeSurveyAggregate, surveyNativeAdminReportEnabled } from './survey-pilot-native'

const score = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('en', {maximumFractionDigits:2}).format(value)

/** English dashboard addendum for a dedicated synthetic loopback fixture only. */
export async function SurveyPilotAdminReport() {
  if (!surveyNativeAdminReportEnabled()) return null
  const payload = await getPayload({config})
  const result = await readNativeSurveyAggregate(payload,new Headers(await headers()))
  if (!result) return null
  return <section aria-labelledby="synthetic-survey-report-title" lang="en" dir="ltr">
    <h2 id="synthetic-survey-report-title">Synthetic survey report</h2>
    <p>Test data only. This report is not available for real learners.</p>
    <table>
      <caption>Course survey response summary</caption>
      <thead><tr><th scope="col">Phase</th><th scope="col">Responses</th><th scope="col">Mean</th></tr></thead>
      <tbody>
        <tr><th scope="row">Before</th><td>{result.before_count}/{result.eligible}</td><td>{score(result.before_average)}</td></tr>
        <tr><th scope="row">After</th><td>{result.after_count}/{result.eligible}</td><td>{score(result.after_average)}</td></tr>
      </tbody>
    </table>
    <p>Matched pairs: {result.paired_count}</p>
    <p>Mean change for matched pairs: {score(result.paired_before === null || result.paired_after === null
      ? null : result.paired_after - result.paired_before)}</p>
  </section>
}
