import {cache} from 'react'
import {publicOffering} from '../offering/runtime'
import {metadataForContent} from './seo'

// React cache is scoped to the current server request, never shared across users.
export const loadPublicOffering = cache(publicOffering)
export type OfferingStage = 'consent' | 'interest' | 'screening' | 'screening/stop' | 'welcome'
const stageTitles: Record<OfferingStage, string> = {
  consent: 'אישור והרשמה לתשלום',
  interest: 'לעדכון כשהקורס ייפתח',
  screening: 'שאלון התאמה',
  'screening/stop': 'שאלון התאמה',
  welcome: 'כניסה',
}

export async function offeringMetadata(slug: string, stage?: OfferingStage) {
  const data = await loadPublicOffering(slug)
  const path = `/courses/${encodeURIComponent(slug)}${stage ? '/' + stage : ''}`
  if (!data) return metadataForContent({path, title: 'המרחב הדיגיטלי', robots: {index: false, follow: false}})
  const {course} = data
  // Stage metadata never reads policies, answers, cookies, or participant state.
  return metadataForContent({path,
    title: stage ? `${stageTitles[stage]} | ${course.title}` : course.landing.heroTitle || course.title,
    seo: stage ? undefined : {title: course.landing.seoTitle, description: course.landing.seoDescription},
    lead: course.landing.lead,
    image: data.shareImageUrl || data.heroUrl ? {url: (data.shareImageUrl || data.heroUrl)!} : undefined,
    ...(stage ? {robots: {index: false, follow: false}} : {}),
  })
}
