'use client'

import { useEffect } from 'react'

export function LandingExperience() {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const scrollBehavior = (): ScrollBehavior => reduced.matches ? 'auto' : 'smooth'

    const goToHash = (hash: string) => {
      if (!hash || hash === '#') return
      let id: string
      try {
        id = decodeURIComponent(hash.slice(1))
      } catch {
        // A malformed fragment (e.g. #%) is not an element id; leave the scroll alone.
        return
      }
      if (id === 'top') {
        window.scrollTo({ top: 0, behavior: scrollBehavior() })
        return
      }
      document.getElementById(id)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
    }

    // Intercept clicks on all same-page hash links (not just #top)
    const onHashClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = (event.target as Element | null)?.closest('a[href^="#"]')
      if (!link || (link as HTMLAnchorElement).target === '_blank') return
      const href = (link as HTMLAnchorElement).getAttribute('href')
      if (!href || href === '#') return
      event.preventDefault()
      goToHash(href)
      if (window.location.hash !== href) window.history.pushState(null, '', href)
      // Keyboard activation (Enter/Space) produces click with detail 0; move focus to the target heading.
      if (event.detail === 0) {
        const id = href.slice(1)
        if (id === 'top') {
          // For #top keyboard activation: focus the brand link, not the empty #top span
          const brand = document.querySelector('header.mast a.brand') as HTMLElement | null
          if (brand) {
            brand.focus({ preventScroll: true })
          }
        } else {
          const target = document.getElementById(id)
          if (target) {
            target.setAttribute('tabindex', '-1')
            target.focus({ preventScroll: true })
          }
        }
      }
    }

    document.addEventListener('click', onHashClick)

    // Client-side navigations can arrive with a hash but skip the browser's hash scroll.
    let secondFrame = 0
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => goToHash(window.location.hash))
    })

    const ribbon = document.querySelector('.ribbon')
    let observer: IntersectionObserver | undefined
    if ('IntersectionObserver' in window && !reduced.matches) {
      observer = new IntersectionObserver((changes) => {
        changes.forEach(({ isIntersecting, target }) => {
          if (!isIntersecting) return
          target.classList.add('in-view')
          observer?.unobserve(target)
        })
      }, { threshold: 0.12 })
      document.querySelectorAll('[data-reveal], .ribbon').forEach((element) => observer?.observe(element))
    } else if (ribbon) {
      ribbon.classList.add('in-view')
    }

    const drift = document.querySelector('[data-drift]') as HTMLElement | null
    const mast = document.querySelector('header.mast') as HTMLElement | null
    let ticking = false
    const update = () => {
      const delta = reduced.matches ? 0 : Math.min(460, Math.max(0, window.scrollY))
      drift?.style.setProperty('--drift', `${delta * 0.10}px`)
      mast?.classList.toggle('is-scrolled', window.scrollY > 8)
      ticking = false
    }
    const onScroll = () => {
      if (!ticking) {
        ticking = true
        window.requestAnimationFrame(update)
      }
    }
    if (drift || mast) {
      window.addEventListener('scroll', onScroll, { passive: true })
      if (typeof reduced.addEventListener === 'function') reduced.addEventListener('change', update)
      update()
    }

    const copy = document.querySelector('[data-copy]') as HTMLButtonElement | null
    const link = document.querySelector('[data-link]') as HTMLInputElement | null
    const status = document.querySelector('[data-copy-status]')
    const nativeShare = document.querySelector('[data-native-share]') as HTMLButtonElement | null
    const canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null
    const showLink = (address: string) => {
      if (!link || !status) return
      link.value = address
      link.hidden = false
      link.focus()
      link.select()
      status.textContent = 'אפשר להעתיק את הקישור מהשדה.'
    }
    const onCopy = async () => {
      if (!canonical || !link || !status) return
      const address = canonical.href
      try {
        await navigator.clipboard.writeText(address)
        link.hidden = true
        status.textContent = 'הקישור הועתק.'
      } catch {
        showLink(address)
      }
    }
    const onNative = async () => {
      if (!canonical || !link || !status) return
      const shareTitle = document.querySelector('meta[property="og:title"]')
      try {
        link.hidden = true
        status.textContent = ''
        await navigator.share({ title: shareTitle?.getAttribute('content') || undefined, url: canonical.href })
      } catch (error) {
        if ((error as { name?: string })?.name !== 'AbortError') showLink(canonical.href)
      }
    }
    if (copy && link && status && canonical) {
      copy.hidden = false
      copy.addEventListener('click', onCopy)
      if (nativeShare && typeof navigator.share === 'function') {
        nativeShare.hidden = false
        nativeShare.addEventListener('click', onNative)
      }
    }

    return () => {
      observer?.disconnect()
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('click', onHashClick)
      window.cancelAnimationFrame(firstFrame)
      if (secondFrame) window.cancelAnimationFrame(secondFrame)
      copy?.removeEventListener('click', onCopy)
      nativeShare?.removeEventListener('click', onNative)
    }
  }, [])

  return null
}