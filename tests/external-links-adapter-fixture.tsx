import {LearnerLink, LearnerButton} from '../app/(learner)/_components/learner-link'
import {CatalogAction} from '../site/catalog-action'
export function AdapterFixture({href}: {href: string}) {
  return <><LearnerLink href={href} target="named" rel="opener nofollow" aria-label="fixture" title="fixture">link</LearnerLink><LearnerButton href={href} target="_blank" rel="opener author" download="fixture.pdf">button</LearnerButton><CatalogAction href={href} label="catalog" upcoming={false}/></>
}
