import {landingPath} from '../landing/site.ts'
// Historical journey fragments identify old root links without hijacking a
// bare home URL or ordinary UTM campaigns. Home section anchors are disjoint.
export const legacyJourneyFragments = ['top', 'main', 'title', 'journey-title', 'practice-title', 'guide-title', 'intro-title', 'research-title', 'results-title', 'faq-title', 'details-title', 'share-title', 'journey', 'practice', 'intro-evening', 'research', 'previous-results', 'previous-immediate', 'previous-challenge', 'faq', 'details']
export function legacyJourneyDestination(hash: string, search = '') {
  return legacyJourneyFragments.includes(hash.slice(1)) ? landingPath + search + hash : null
}
