import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { VideoThumbnail } from '../app/(learner)/_components/video-thumbnail'
import { LearnerTheme } from '../app/(learner)/_components/learner-theme'
import { ContinueCard, ContinueHint } from '../app/(learner)/_components/continue-lesson'

// Synthetic lesson only; these actual components do not play or save progress.
export function mount(container: HTMLElement) {
  const root = createRoot(container)
  let opened = 0
  return {
    render(videoId?: string | null) {
      const target = { lesson: { id: 1, title: 'שיעור לדוגמה', videoId }, positionSeconds: 12, timeLabel: '0:12' }
      flushSync(() => root.render(<LearnerTheme>
        <section data-variant="card"><ContinueCard target={target} onOpen={() => { opened++ }} reduceMotion /></section>
        <section data-variant="hint"><ContinueHint target={target} /></section>
        <section data-variant="row"><VideoThumbnail videoId={videoId} width={80} /></section>
      </LearnerTheme>))
    },
    opened: () => opened,
    unmount: () => flushSync(() => root.unmount()),
  }
}
