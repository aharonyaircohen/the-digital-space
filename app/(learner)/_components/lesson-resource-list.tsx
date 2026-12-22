import {publicLinkProps} from '../../../site/link-policy'
import type {LessonResource} from './lesson-resources'

/** A single native anchor per resource preserves Enter and modified-click behavior. */
export function LessonResourceList({resources}: {resources: LessonResource[]}) {
  return <ul data-lesson-resources>{resources.map((resource, index) => <li key={`${resource.href}-${index}`}>
    <a href={resource.href} {...publicLinkProps(resource.href)}>
      <span data-resource-copy><span data-resource-title>{resource.title}</span><bdi dir="ltr" data-resource-domain>{resource.hostname}</bdi></span>
      <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M7 17 17 7M7 7h10v10" /></svg>
    </a>
  </li>)}</ul>
}
