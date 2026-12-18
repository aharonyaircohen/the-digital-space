'use client'
import Link from 'next/link'
import {useEffect, useId, useRef, useState} from 'react'
import type {MouseEvent} from 'react'
import {ArticleCards} from './article-cards'
import type {ArticleCardData} from './article-cards'
import {categoryHref, hrefWithQuery, queryFromHref, titleMatches} from './article-search-state'
import type {SearchParams} from './article-search-state'
import './article-search.css'

type Props = {articles: ArticleCardData[]; topics: readonly string[]; initialQuery?: string; initialTopic?: string; params?: SearchParams}
export function ArticleSearch({articles, topics, initialQuery = '', initialTopic, params = {}}: Props) {
  const [query, setQuery] = useState(initialQuery)
  const [topic, setTopic] = useState(initialTopic)
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const filtered = articles.filter(a => (!topic || a.topic === topic) && titleMatches(a.title, query))

  useEffect(() => {
    const sync = () => {
      setQuery(queryFromHref(window.location.href))
      const next = new URL(window.location.href).searchParams.get('topic') || undefined
      setTopic(next && topics.includes(next) ? next : undefined)
    }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [topics])

  const update = (value: string) => {
    // Retain typed spaces in the input; normalize only for matching and the address.
    setQuery(value)
    window.history.replaceState(window.history.state, '', hrefWithQuery(window.location.href, value))
  }
  const chooseTopic = (event: MouseEvent<HTMLAnchorElement>, next?: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    window.history.pushState(null, '', categoryHref(params, next, query))
    setTopic(next)
  }
  const reset = () => {update(''); inputRef.current?.focus()}

  return <>
    <nav className="article-topics" aria-label="מאמרים">
      <Link href={categoryHref(params, undefined, query)} onClick={event => chooseTopic(event)} aria-current={!topic ? 'page' : undefined}>מאמרים</Link>
      {topics.map(t => <Link key={t} href={categoryHref(params, t, query)} onClick={event => chooseTopic(event, t)} aria-current={topic === t ? 'page' : undefined}>{t}</Link>)}
    </nav>
    <div className="article-search">
      <div className="article-search-field" role="search" aria-label="מאמרים">
        <label htmlFor={inputId}>חיפוש לפי כותרת</label>
        <input ref={inputRef} id={inputId} type="search" value={query} autoComplete="off" onChange={event => update(event.target.value)}/>
      </div>
      <p className="article-search-count" role="status" aria-live="polite" aria-atomic="true">מאמרים: {filtered.length}</p>
      {query !== '' && <button type="button" className="article-search-reset" onClick={reset}>ניקוי החיפוש</button>}
      <ArticleCards articles={filtered}/>
      {filtered.length === 0 && <p className="article-search-empty">לא נמצאו מאמרים</p>}
    </div>
  </>
}
