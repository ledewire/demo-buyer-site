'use client'

import { useEffect, useRef, useState } from 'react'
import type { PublicationWorkListResponse } from '@ledewire/node'
import { MAX_EXPORT_URLS } from '@/lib/export-urls'
import { formatCount } from '@/lib/format'
import { requestPage, urlMatches, type WorksFilters } from './works-pages'

/** Part of a result set: what the pages read so far held, and where the next one starts. */
export interface ResultPages {
  urls: string[]
  /** The next page's cursor; null when every page has been read. */
  cursor: string | null
  /** Whether a page left articles out because they carry no modification dates. */
  undated: boolean
}

/** Where reading a result set's pages has got to. */
export type ReadStatus =
  /** Pages are left, and nothing is reading them. */
  | { name: 'partial' }
  /** Reading the next page for a quote, or waiting `waitSeconds` out a rate limit first. */
  | { name: 'reading'; waitSeconds?: number }
  /** Every page has been read. */
  | { name: 'done' }
  /** Stopped with pages left, because more articles match a quote than an export can hold. */
  | { name: 'capped' }
  /** Stopped with pages left, because a page failed to load. */
  | { name: 'failed' }

/** Whether reading stopped for good: every page read, or as many as an export can hold. */
export function isFinal(status: ReadStatus | null): boolean {
  return status?.name === 'done' || status?.name === 'capped'
}

/**
 * Whether `count` matching articles is all there is to know: every page is read, or more match
 * than an export can hold. A capped count that "Filter by URL" narrows below that may be short.
 */
export function isComplete(count: number, status: ReadStatus): boolean {
  return status.name === 'done' || (status.name === 'capped' && count > MAX_EXPORT_URLS)
}

/** The overview line for `count` matching articles, read as far as `status` says. */
export function countLabel(count: number, status: ReadStatus): string {
  if (!isComplete(count, status)) return `${formatCount(count)}+ articles so far`
  if (status.name === 'capped') return `${formatCount(MAX_EXPORT_URLS)}+ articles`
  return `${formatCount(count)} ${count === 1 ? 'article' : 'articles'}`
}

/** How many of `urls` contain the "Filter by URL" text. */
export function matchingCount(urls: string[], urlFilter: string): number {
  return urls.filter((url) => urlMatches(url, urlFilter)).length
}

/** What the first page of a result set holds, and where the next one starts. */
function firstPages(page: PublicationWorkListResponse): ResultPages {
  return withPage({ urls: [], cursor: null, undated: false }, page)
}

/** The pages read so far with `page` added after them. */
function withPage(pages: ResultPages, page: PublicationWorkListResponse): ResultPages {
  return {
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
  /** Tells this result set's count from those before it. */
  id: number
  filters: WorksFilters
  pages: ResultPages
  /** The pages a quote read, by the cursor that asked for them, for "Load more" to show. */
  read: Map<string, PublicationWorkListResponse>
  controller: AbortController
  /** Resolves to the message of the failure it stopped on, or null. */
  loop: Promise<string | null> | null
  /** Stops the loop, as soon as its quote stops; it also stops with the result set. */
  loopController: AbortController | null
  /** The "Filter by URL" text of a quote waiting on the reading; null when none is. */
  quoteUrlFilter: string | null
}

/**
 * The pages of the result set on screen that the browser has: its first ones, those "Load more"
 * added, and those a quote read, so the page can say how many articles match so far. It reads
 * nothing on its own: only a quote for all results reads on, until more articles match than an
 * export can hold or every page is read. "Load more" shows the pages a quote read; it asks for a
 * page itself only when no quote has.
 */
export function useResultPages(publicationId: string) {
  const [state, setState] = useState<{
    id: number
    pages: ResultPages
    status: ReadStatus
  } | null>(null)
  const currentSet = useRef<ResultSet | null>(null)

  // Leaving the page stops it.
  useEffect(() => () => currentSet.current?.controller.abort(), [])

  function show(set: ResultSet, status: ReadStatus) {
    setState({ id: set.id, pages: set.pages, status })
  }

  /** Whether a quote is waiting on more pages than these: some are left, and it can take more. */
  function wantsNextPage({ pages, quoteUrlFilter }: ResultSet): boolean {
    if (!pages.cursor || quoteUrlFilter === null) return false
    return matchingCount(pages.urls, quoteUrlFilter) <= MAX_EXPORT_URLS
  }

  /** Where `set` stands with no page being read. */
  function restingStatus({ pages, quoteUrlFilter }: ResultSet): ReadStatus {
    if (!pages.cursor) return { name: 'done' }
    // The quote is still waiting, so reading stopped because it can take no more.
    return { name: quoteUrlFilter === null ? 'partial' : 'capped' }
  }

  /** Adds `page`, asked for with `cursor`, unless a page with that cursor is already in. */
  function addPage(set: ResultSet, cursor: string, page: PublicationWorkListResponse) {
    if (set.pages.cursor !== cursor) return
    set.pages = withPage(set.pages, page)
    set.read.set(cursor, page)
  }

  /** Shows where `set` stands once its loop stopped, unless newer results replaced it. */
  function stopped(set: ResultSet): null {
    if (currentSet.current === set) show(set, restingStatus(set))
    return null
  }

  async function readPages(set: ResultSet, signal: AbortSignal): Promise<string | null> {
    while (wantsNextPage(set)) {
      show(set, { name: 'reading' })
      const cursor = set.pages.cursor!
      const result = await Promise.race([
        requestPage(publicationId, set.filters, cursor, signal),
        aborted(signal).then(() => null),
      ])
      if (!result || signal.aborted) return stopped(set)
      if ('error' in result) {
        if (result.retryAfter === undefined) {
          show(set, { name: 'failed' })
          return result.error
        }
        show(set, { name: 'reading', waitSeconds: result.retryAfter })
        await wait(result.retryAfter, signal)
        if (signal.aborted) return stopped(set)
        continue
      }
      addPage(set, cursor, result.page)
    }
    show(set, restingStatus(set))
    return null
  }

  /** Starts the reading loop for `set`, or returns the one already running. */
  function loopFor(set: ResultSet): Promise<string | null> {
    if (set.loop) return set.loop
    const controller = new AbortController()
    set.controller.signal.addEventListener('abort', () => controller.abort())
    set.loopController = controller
    const loop = readPages(set, controller.signal).finally(() => {
      if (set.loop === loop) set.loop = null
    })
    set.loop = loop
    return loop
  }

  /**
   * Starts a new result set, whose first page is `first`, loaded with `filters`. Any reading of the
   * results before it stops, and nothing it later hears changes the new count.
   */
  function reset(first: PublicationWorkListResponse, filters: WorksFilters) {
    currentSet.current?.controller.abort()
    const set: ResultSet = {
      id: (currentSet.current?.id ?? 0) + 1,
      filters,
      pages: firstPages(first),
      read: new Map(),
      controller: new AbortController(),
      loop: null,
      loopController: null,
      quoteUrlFilter: null,
    }
    currentSet.current = set
    show(set, restingStatus(set))
  }

  /**
   * Counts `page`, which the list loaded with `cursor` after the pages before it. A page of other
   * results, or one a quote already read, changes nothing.
   */
  function extend(cursor: string, page: PublicationWorkListResponse) {
    const set = currentSet.current
    if (!set || set.pages.cursor !== cursor) return
    addPage(set, cursor, page)
    if (!set.loop) show(set, restingStatus(set))
  }

  /** The page a quote read with `cursor`, if one did; else null. */
  function pageReadByQuote(cursor: string): PublicationWorkListResponse | null {
    return currentSet.current?.read.get(cursor) ?? null
  }

  /**
   * Reads on until more articles than an export can hold contain `urlFilter`, or every page is
   * read. Resolves to the pages, the message of a failure, or null when `signal` aborted, the
   * results changed, or there are none yet.
   */
  async function readFor(
    urlFilter: string,
    signal: AbortSignal,
  ): Promise<{ pages: ResultPages } | { error: string } | null> {
    const set = currentSet.current
    if (!set) return null
    set.quoteUrlFilter = urlFilter
    try {
      const error = await Promise.race([loopFor(set), aborted(signal).then(() => null)])
      if (signal.aborted || currentSet.current !== set) return null
      return error ? { error } : { pages: set.pages }
    } finally {
      set.quoteUrlFilter = null
      // A stopped quote stops its reading too, mid-page or mid-wait.
      if (signal.aborted) set.loopController?.abort()
    }
  }

  return {
    /** Tells one result set's count from the next one's. */
    id: state?.id ?? null,
    pages: state?.pages ?? null,
    status: state?.status ?? null,
    reset,
    extend,
    pageReadByQuote,
    readFor,
  }
}

export type ResultReader = ReturnType<typeof useResultPages>
