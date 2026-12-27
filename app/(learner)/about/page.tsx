import {aboutCopy} from '../../../site/home-about-copy'
import {metadataForPage} from '../../../site/seo'
import '../../../site/site.css'
import '../../../site/about.css'

export const generateMetadata = () => metadataForPage({title: aboutCopy.title, seo: {description: aboutCopy.paragraphs[0]}}, '/about')

export default function About() {
  const [closingStart, closingEnd] = aboutCopy.closing.split(aboutCopy.email)
  return <div className="site-content">
    <main id="learner-main" tabIndex={-1} className="site-section">
      <article className="site-wrap site-about" aria-labelledby="about-title">
        <header className="site-section-heading">
          <h1 id="about-title">{aboutCopy.title}</h1>
        </header>
        {aboutCopy.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        <p>{aboutCopy.intro}</p>
        {aboutCopy.areas.length > 0 && <ul>{aboutCopy.areas.map(area => <li key={area}>{area}</li>)}</ul>}
        <p>{aboutCopy.disclaimer}</p>
        <p>{closingStart}<a href={'mailto:' + aboutCopy.email} dir="ltr">{aboutCopy.email}</a>{closingEnd}</p>
      </article>
    </main>
  </div>
}
