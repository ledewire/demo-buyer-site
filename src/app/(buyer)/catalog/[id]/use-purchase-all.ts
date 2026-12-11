'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MAX_EXPORT_URLS } from '@/lib/export-urls'
import { requestPage, urlMatches, type WorksFilters } from './works-pages'

/** Part of a result set: what the pages read so far held, and where the next one starts. */
export interface ResultPages {
  /** How many pages have been read. */
  count: number
  urls: string[]
  /** The next page's cursor; null when every page has been read. */
  cursor: string | null
  /** Whether a page left articles out because they carry no modification dates. */
  undated: boolean
}

/** What a purchase is doing, for the Buyer. */
export type PurchaseStep =
  | { name: 'gathering'; found: number; waitSeconds?: number }
  /** Every article is in hand; checking for earlier purchases, then requesting the quote. */
  | { name: 'quoting' }

const number = (n: number) => n.toLocaleString('en-US')

/** POSTs article URLs; resolves to the answer's body, or the message to show when it failed. */
async function postUrls(
  path: string,
  urls: string[],
  signal?: AbortSignal,
): Promise<{ data: Record<string, unknown> } | { error: string }> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls }),
      signal,
    })
    const data = await res.json()
    return res.ok ? { data } : { error: data.error ?? 'Failed to request a quote' }
  } catch {
    return { error: 'Network error — please try again' }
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

/** What the Buyer should know about earlier purchases of `urls`, or null when there are none. */
async function earlierPurchaseWarning(urls: string[], signal: AbortSignal): Promise<string | null> {
  const checked = await postUrls('/api/purchases/matches', urls, signal)
  if ('error' in checked) {
    return "We couldn't check whether you have already bought any of these articles. Any you have will be charged again."
  }
  const bought = Number(checked.data.count)
  if (bought === 0) return null
  return `You have already bought ${number(bought)} of these articles. You will be charged again for ${bought === 1 ? 'it' : 'them'}.`
}

/**
 * Buys a whole result set at once, up to the point of approval: `run` gathers every article in
 * it, requests one quote and opens that export. What it has gathered is kept when it stops or
 * fails, so the next `run` continues from there, until `discard`.
 */
export function usePurchaseAll(publicationId: string, onError: (message: string) => void) {
  const router = useRouter()
  const [step, setStep] = useState<PurchaseStep | null>(null)
  const running = useRef<AbortController | null>(null)
  const gathered = useRef<ResultPages | null>(null)

  // Leaving the page stops it.
  useEffect(() => () => running.current?.abort(), [])

  const stop = useCallback(() => {
    running.current?.abort()
    setStep(null)
  }, [])

  const discard = useCallback(() => {
    gathered.current = null
  }, [])

  /**
   * Reads the pages after `start`, until there are no more or more articles match than an export
   * can hold. Resolves to the matching URLs, or null when it stopped or failed.
   */
  async function gather(
    start: ResultPages,
    filters: WorksFilters,
    urlFilter: string,
    signal: AbortSignal,
  ): Promise<string[] | null> {
    const urls = new Set(start.urls)
    let pages = start
    const matching = [...urls].filter((url) => urlMatches(url, urlFilter))
    while (pages.cursor && matching.length <= MAX_EXPORT_URLS) {
      setStep({ name: 'gathering', found: matching.length })
      const result = await requestPage(publicationId, filters, pages.cursor, signal)
      if (signal.aborted) return null
      if ('error' in result) {
        if (result.retryAfter === undefined) {
          onError(result.error)
          return null
        }
        setStep({ name: 'gathering', found: matching.length, waitSeconds: result.retryAfter })
        await wait(result.retryAfter, signal)
        if (signal.aborted) return null
        continue
      }

      const { page } = result
      for (const { url } of page.works) {
        if (urls.has(url)) continue
        urls.add(url)
        if (urlMatches(url, urlFilter)) matching.push(url)
      }
      pages = {
        count: pages.count + 1,
        urls: [...urls],
        cursor: page.next_cursor,
        undated: pages.undated || page.date_filter === 'unsupported',
      }
      gathered.current = pages
    }
    return matching
  }

  /** Gathers, warns and requests the quote; opens its export unless `signal` aborts first. */
  async function purchase(
    start: ResultPages,
    filters: WorksFilters,
    urlFilter: string,
    signal: AbortSignal,
  ) {
    const matching = await gather(start, filters, urlFilter, signal)
    if (!matching) return
    if (matching.length === 0) return onError('No articles match, so there is nothing to purchase.')

    setStep({ name: 'quoting' })
    const urls = matching.slice(0, MAX_EXPORT_URLS)
    const max = number(MAX_EXPORT_URLS)
    const warnings: string[] = []
    if (matching.length > MAX_EXPORT_URLS) {
      warnings.push(`More than ${max} articles match. Only the first ${max} can be bought at once.`)
    }
    if (gathered.current?.undated) {
      warnings.push(
        "Articles without modification dates can't be included in a date range, so some may be missing.",
      )
    }
    const earlier = await earlierPurchaseWarning(urls, signal)
    if (signal.aborted) return
    if (earlier) warnings.push(earlier)
    const question = `Request a quote for ${number(urls.length)} ${urls.length === 1 ? 'article' : 'articles'}?`
    if (warnings.length > 0 && !window.confirm([...warnings, question].join('\n\n'))) return

    const quote = await postUrls('/api/exports', urls)
    if (signal.aborted) return
    if ('error' in quote) return onError(quote.error)
    router.push(`/exports/${encodeURIComponent(String(quote.data.id))}`)
  }

  /** Buys the result set whose first pages are `loaded`, keeping URLs that contain `urlFilter`. */
  async function run(loaded: ResultPages, filters: WorksFilters, urlFilter: string) {
    const controller = new AbortController()
    running.current = controller
    // The list can have loaded past where gathering stopped, or the other way round.
    const kept = gathered.current
    const start = kept && kept.count > loaded.count ? kept : loaded
    gathered.current = start
    await purchase(start, filters, urlFilter, controller.signal)
    if (!controller.signal.aborted) setStep(null)
  }

  return { step, run, stop, discard }
}
