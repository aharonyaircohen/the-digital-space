/* eslint-disable @next/next/no-html-link-for-pages -- Full-page navigation preserves the independent landing layout. */
'use client'

/* eslint-disable @next/next/no-img-element */
import { useState, useEffect, useRef, useCallback } from 'react'
import { LearnerThemeControl } from '../../../../(learner)/_components/learner-theme'

const navLinks = [
  { href: '#practice', label: 'התרגול' },
  { href: '#journey', label: 'שבעת הערבים' },
  { href: '#faq', label: 'שאלות נפוצות' },
] as const

export function LandingNav() {
  const [isOpen, setIsOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const previousActiveElement = useRef<HTMLElement | null>(null)

  const closeMenu = useCallback((focusHamburger = true) => {
    setIsOpen(false)
    if (focusHamburger && buttonRef.current) {
      buttonRef.current.focus({ preventScroll: true })
    }
  }, [])

  const openMenu = useCallback(() => {
    previousActiveElement.current = document.activeElement as HTMLElement
    setIsOpen(true)
    // Focus first link in panel after render
    setTimeout(() => {
      const firstLink = panelRef.current?.querySelector('a[href]') as HTMLElement | null
      firstLink?.focus({ preventScroll: true })
    }, 0)
  }, [])

  const onNavLinkClick = useCallback(() => {
    if (isOpen) closeMenu(false)
  }, [isOpen, closeMenu])

  const toggleMenu = useCallback(() => {
    if (isOpen) closeMenu()
    else openMenu()
  }, [isOpen, closeMenu, openMenu])

  // Handle Escape key
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isOpen) {
        closeMenu(true)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOpen, closeMenu])

  // Handle outside click
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!isOpen) return
      const target = event.target as Node
      if (panelRef.current?.contains(target)) return
      if (buttonRef.current?.contains(target)) return
      closeMenu(false)
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [isOpen, closeMenu])

  // The panel is non-modal: keyboard focus can leave it (Tab/Shift+Tab) without a
  // click, while the body stays scroll-locked and the page remains focusable behind
  // it. Close without moving focus so the newly focused element keeps its focus.
  useEffect(() => {
    if (!isOpen) return
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (panelRef.current?.contains(target)) return
      if (buttonRef.current?.contains(target)) return
      closeMenu(false)
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [isOpen, closeMenu])

  // Body scroll lock
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [isOpen])

  // Close the menu when the viewport leaves the mobile breakpoint, otherwise the
  // body stays scroll-locked even though the panel is hidden by CSS.
  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 1000px)')
    const onChange = (event: MediaQueryListEvent) => {
      if (!event.matches) closeMenu(false)
    }
    mobile.addEventListener('change', onChange)
    return () => mobile.removeEventListener('change', onChange)
  }, [closeMenu])

  return (
    <>
      <header className="mast">
        <div className="frame mast-inner">
          <a href="#top" className="brand" aria-label="מסע בנשימה, תחילת העמוד">
            <img src="/courses/masa-banishima/mark.svg" width="38" height="38" alt="" />
            מסע בנשימה
          </a>

          <nav className="nav" aria-label="ניווט ראשי">
            <a href="#practice">התרגול</a>
            <a href="#journey">שבעת הערבים</a>
            <a href="#faq">שאלות נפוצות</a>
          </nav>
          <a href="#details" className="mast-cta" onClick={onNavLinkClick}>
            פרטי האתגר <span aria-hidden="true">↙</span>
          </a>
          <a href="/login" className="mast-login" onClick={onNavLinkClick}>
            כניסה ללימוד
          </a>
          <div className="mast-theme">
            <LearnerThemeControl />
          </div>

          <button
            ref={buttonRef}
            type="button"
            className="hamburger"
            aria-expanded={isOpen}
            aria-controls="mobile-nav-panel"
            aria-label={isOpen ? 'סגור תפריט' : 'פתח תפריט'}
            onClick={toggleMenu}
          >
            <span className="hamburger-box" aria-hidden="true">
              <span className="hamburger-inner" />
            </span>
          </button>

          <div
            id="mobile-nav-panel"
            ref={panelRef}
            className="mobile-nav-panel"
            role="navigation"
            aria-label="ניווט ראשי"
            hidden={!isOpen}
          >
            <nav className="mobile-nav">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="mobile-nav-link"
                  onClick={onNavLinkClick}
                >
                  {link.label}
                </a>
              ))}
              <a
                href="/login"
                className="mobile-nav-login"
                onClick={onNavLinkClick}
              >
                כניסה ללימוד
              </a>
            </nav>
            <div className="mobile-nav-theme">
              <LearnerThemeControl />
            </div>
          </div>
        </div>
      </header>
    </>
  )
}