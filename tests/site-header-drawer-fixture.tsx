import {createRoot, type Root} from 'react-dom/client'
import {LearnerTheme} from '../app/(learner)/_components/learner-theme'
import {SiteHeader, type SiteHeaderUser} from '../app/(learner)/_components/site-header'
let root: Root
export function mount(node: HTMLElement, signedIn: boolean, user: SiteHeaderUser) {
  root = createRoot(node)
  root.render(<LearnerTheme><SiteHeader signedIn={signedIn} user={user} sampleAvailable courses={[{id: 5, title: 'הקורסים שלי'}]}/></LearnerTheme>)
}
export function unmount() { root.unmount() }
