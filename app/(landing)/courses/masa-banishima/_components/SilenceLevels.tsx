/* eslint-disable @next/next/no-html-link-for-pages -- Same-tab full-page navigation preserves the independent landing layout. */
import {silenceLevelsCopy as copy} from './silence-levels-copy'

export function SilenceLevels() {
  return <section className="silence-levels" id="silence-levels" aria-labelledby="silence-levels-title">
    <div className="frame">
      <h2 id="silence-levels-title">{copy.title}</h2>
      <p className="silence-levels-intro">{copy.intro}</p>
      <ol>{copy.levels.map(level => <li key={level.label}><strong>{level.label}</strong><p>{level.text}</p></li>)}</ol>
      <a href="/articles/4622">{copy.link.label}</a>
    </div>
  </section>
}
