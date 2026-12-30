/* eslint-disable @next/next/no-img-element -- Gated original assets must bypass image optimization caches. */
import quotes from '../../../../../content/masa-testimonials/quotes.json'
import styles from './testimonials.module.css'

export const meetingTime = 'כל ערב בשעה 21:00, אונליין בגוגל מיט'

export function Testimonials() {
  return <section className="guide" id="testimonials" aria-labelledby="testimonials-title">
    <div className="frame">
      <h2 id="testimonials-title">מה כתבו משתתפות בסבבים הקודמים של התהליך</h2>
      <div className={styles.grid}>{quotes.map(quote => <figure className={styles.quote} key={quote.name}>
        <blockquote>{quote.text}</blockquote>
        <figcaption>{quote.image && <img src={'/courses/masa-banishima/testimonials/' + quote.image} width="72" height="72" loading="lazy" alt=""/>}<span>{quote.name}</span></figcaption>
      </figure>)}</div>
    </div>
  </section>
}

export function ResearchLink({label, arrow}: {label: string; arrow: string}) {
  return <a href="https://aharonyaircohen.github.io/breath-and-silence-site/" target="_blank" rel="noopener noreferrer">{label}<span aria-hidden="true">{arrow}</span></a>
}
