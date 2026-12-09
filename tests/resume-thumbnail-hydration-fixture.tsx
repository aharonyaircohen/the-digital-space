import { hydrateRoot } from 'react-dom/client'
import { ContinueCard, ContinueHint } from '../app/(learner)/_components/continue-lesson'
import { VideoThumbnail } from '../app/(learner)/_components/video-thumbnail'

// The server and browser render the same actual consumers, without playback or progress.
export function HydrationFixture({ onOpen = () => {} }: { onOpen?: () => void }) {
  const target = { lesson: { id: 7, title: 'שיעור סינתטי', videoId: 'M7lc1UVf-VE' }, positionSeconds: 12, timeLabel: '0:12' }
  return <>
    <section data-variant="card"><ContinueCard target={target} onOpen={onOpen} reduceMotion /></section>
    <section data-variant="hint"><ContinueHint target={target} /></section>
    <section data-variant="row"><VideoThumbnail videoId={target.lesson.videoId} width={80} /></section>
  </>
}

export function hydrate(container: HTMLElement, onOpen: () => void) {
  return hydrateRoot(container, <HydrationFixture onOpen={onOpen} />)
}
