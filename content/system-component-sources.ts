import manualSource from './manual-ro-vortex.json' with {type: 'json'}
import type {SystemComponentSources} from './manual-system'

// Register future guide data here; the model and card renderer remain generic.
const sourcesBySystem: Record<string, SystemComponentSources> = {
  'manual-ro-vortex': manualSource.componentSources,
}
export function systemComponentSources(slug: string): SystemComponentSources {
  return Object.hasOwn(sourcesBySystem, slug) ? sourcesBySystem[slug] : {}
}
