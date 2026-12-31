export function LandingNav({shortLanding = false}: {shortLanding?: boolean}) {
  return <nav className="frame nav" aria-label="מסע בנשימה">
    {shortLanding ? <a href="#journey">התרגול</a> : <a href="#practice">התרגול</a>}
    <a href="#journey">שבעת הערבים</a>
    <a href="#faq">שאלות נפוצות</a>
    <a href="#details">פרטי האתגר</a>
  </nav>
}
