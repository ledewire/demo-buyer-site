'use client'

import { useEffect, useRef, useState } from 'react'
import type { PublicationWorkListResponse } from '@ledewire/node'
import { MAX_EXPORT_URLS } from '@/lib/export-urls'
import { formatCount } from '@/lib/format'
import { requestPage, urlMatches, type WorksFilters } from './works-pages'

/** Part of a result set: what the pages read so far held, and where the next one starts. */
export interface ResultPages {
  pagesRead: number
  urls: string[]
  /** The next page's cursor; null when every page has been read. */
  cursor: string | null
  /** Whether a page left articles out because they carry no modification dates. */
  undated: boolean
}

/** Where reading a result set's pages has got to. */
export type ReadStatus =
  /** Reading the next page, or waiting `waitSeconds` out a rate limit first. */
  | { name: 'reading'; waitSeconds?: number }
  /** Every page has been read. */
  | { name: 'done' }
  /** Stopped with pages left, because more articles were read than an export can hold. */
  | { name: 'capped' }
  /** Stopped with pages left, because a page failed to load. */
  | { name: 'failed' }

/** The overview line for `count` matching articles, read as far as `status` says. */
export function countLabel(count: number, status: ReadStatus): string {
  const articles = (n: number) => `${formatCount(n)} ${n === 1 ? 'article' : 'articles'}`
  switch (status.name) {
    case 'done':
      return articles(count)
    case 'capped':
      return `${formatCount(Math.min(count, MAX_EXPORT_URLS))}+ articles`
    default:
      return `${formatCount(count)}+ articles so far`
  }
}

/** How many of `urls` contain the "Filter by URL" text. */
export function matchingCount(urls: string[], urlFilter: string): number {
  return urls.filter((url) => urlMatches(url, urlFilter)).length
}

/** The pages read so far with `page` added after them. */
export function withPage(pages: ResultPages, page: PublicationWorkListResponse): ResultPages {
  return {
    pagesRead: pages.pagesRead + 1,
    urls: [...new Set([...pages.urls, ...page.works.map((w) => w.url)])],
    cursor: page.next_cursor,
    undated: pages.undated || page.date_filter === 'unsupported',
  }
}

/** Resolves after `seconds`, or as soon as `signal` aborts. */
function wait(seconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, seconds * 1000)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** Resolves once `signal` aborts. */
function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve())
  })
}

/** One result set being read, and the loop reading it, if one is running. */
interface ResultSet {
  filters: WorksFilters
  pages: ResultPages
  controller: AbortController
  /** Resolves to the message of the failure it stopped on, or null. */
  loop: Promise<string | null> | null
}

/**
 * Reads every page of the result set on screen in the background, so the page can say how many
 * articles match. Reading stops once more articles were read than an export can hold. A quote
 * for all results reads on from where this got to, in the same loop, so no page is read twice
 * and two reads never run at once.
 */
export function useResultPages(publicationId: string) {
  const [read, setRead] = useState<{ pages: ResultPages; status: ReadStatus } | null>(null)
  const current = useRef<ResultSet | null>(null)
  // The "Filter by URL" text of a quote waiting on the reading; null when none is.
  const demand = useRef<string | null>(null)

  // Leaving the page stops it.
  useEffect(() => () => current.current?.controller.abort(), [])

  /** Whether another page should be read: there is one, and what is wanted isn't in hand yet. */
  function wanted(pages: ResultPages): boolean {
    if (!pages.cursor) return false
    const urlFilter = demand.current
    const matching = urlFilter === null ? pages.urls.length : matchingCount(pages.urls, urlFilter)
    return matching <= MAX_EXPORT_URLS
  }

  async function readPages(set: ResultSet): Promise<string | null> {
    const { signal } = set.controller
    while (wanted(set.pages)) {
      setRead({ pages: set.pages, status: { name: 'reading' } })
      const result = await requestPage(publicationId, set.filters, set.pages.cursor!, signal)
      if (signal.aborted) return null
      if ('error' in result) {
        if (result.retryAfter === undefined) {
          setRead({ pages: set.pages, status: { name: 'failed' } })
          return result.error
        }
        setRead({ pages: set.pages, status: { name: 'reading', waitSeconds: result.retryAfter } })
        await wait(result.retryAfter, signal)
        if (signal.aborted) return null
        continue
      }
      set.pages = withPage(set.pages, result.page)
    }
    setRead({ pages: set.pages, status: { name: set.pages.cursor ? 'capped' : 'done' } })
    return null
  }

  /** Starts the reading loop for `set`, or returns the one already running. */
  function loopFor(set: ResultSet): Promise<string | null> {
    if (set.loop) return set.loop
    const loop = readPages(set).finally(() => {
      if (set.loop === loop) set.loop = null
    })
    set.loop = loop
    return loop
  }

  /**
   * Starts reading a new result set, whose first page is `first`, loaded with `filters`. Any
   * reading of the results before it stops, and nothing it later hears changes the new count.
   */
  function reset(first: ResultPages, filters: WorksFilters) {
    current.current?.controller.abort()
    const set: ResultSet = { filters, pages: first, controller: new AbortController(), loop: null }
    current.current = set
    setRead({ pages: first, status: { name: first.cursor ? 'reading' : 'done' } })
    loopFor(set)
  }

  /**
   * Reads on until more articles than an export can hold contain `urlFilter`, or every page is
   * read, starting from `loaded` when the list has loaded further than the reading. Resolves to
   * the pages, the message of a failure, or null when `signal` aborted or the results changed.
   */
  async function readFor(
    urlFilter: string,
    loaded: ResultPages,
    signal: AbortSignal,
  ): Promise<{ pages: ResultPages } | { error: string } | null> {
    const set = current.current
    if (!set) return { pages: loaded }
    if (!set.loop && loaded.pagesRead > set.pages.pagesRead) set.pages = loaded
    demand.current = urlFilter
    try {
      const error = await Promise.race([loopFor(set), aborted(signal).then(() => null)])
      if (signal.aborted || current.current !== set) return null
      return error ? { error } : { pages: set.pages }
    } finally {
      demand.current = null
    }
  }

  return { pages: read?.pages ?? null, status: read?.status ?? null, reset, readFor }
}

export type ResultReader = ReturnType<typeof useResultPages>
