'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MAX_EXPORT_URLS } from '@/lib/export-urls'
import { formatCount } from '@/lib/format'
import { matchingCount, type ResultPages, type ResultReader } from './use-result-pages'
import { urlMatches } from './works-pages'

/** What a quote request for all results is doing, for the Buyer. */
export type QuoteAllStep =
  | { name: 'gathering'; found: number; waitSeconds?: number }
  /** Every article is in hand; checking for earlier purchases, then requesting the quote. */
  | { name: 'quoting' }

const UNDATED_WARNING =
  "Articles without modification dates can't be included in a date range, so some may be missing."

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

/** What the Buyer should know about earlier purchases of `urls`, or null when there are none. */
async function earlierPurchaseWarning(urls: string[], signal: AbortSignal): Promise<string | null> {
  const checked = await postUrls('/api/purchases/matches', urls, signal)
  const bought = 'data' in checked ? checked.data.count : undefined
  if (typeof bought !== 'number') {
    return "We couldn't check whether you have already bought any of these articles. Any you have will be charged again."
  }
  if (bought === 0) return null
  return `You have already bought ${formatCount(bought)} of these articles. You will be charged again for ${bought === 1 ? 'it' : 'them'}.`
}

/** What a quote request is doing; the gathering count comes from the reading it waits on. */
type QuotePhase = { name: 'gathering'; urlFilter: string } | { name: 'quoting' }

/**
 * Requests a quote for a whole result set at once, up to the point of approval: `run` waits for
 * `reader` to have every article in it, requests one quote and opens that export. What was read
 * stays read when it stops or fails, so the next `run` continues from there.
 */
export function useQuoteAll(reader: ResultReader, onError: (message: string) => void) {
  const router = useRouter()
  const [phase, setPhase] = useState<QuotePhase | null>(null)
  const running = useRef<AbortController | null>(null)

  // Leaving the page stops it.
  useEffect(() => () => running.current?.abort(), [])

  // Stops the quote. The reading it waited on goes on, for the count.
  const stop = useCallback(() => {
    running.current?.abort()
    setPhase(null)
  }, [])

  let step: QuoteAllStep | null = null
  if (phase?.name === 'gathering') {
    const status = reader.status
    step = {
      name: 'gathering',
      found: matchingCount(reader.pages?.urls ?? [], phase.urlFilter),
      waitSeconds: status?.name === 'reading' ? status.waitSeconds : undefined,
    }
  } else if (phase) {
    step = phase
  }

  /**
   * Gathers, warns and requests the quote; opens its export unless `signal` aborts first.
   * Resolves to whether it opened one.
   */
  async function requestQuote(
    loaded: ResultPages,
    urlFilter: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    setPhase({ name: 'gathering', urlFilter })
    const gathered = await reader.readFor(urlFilter, loaded, signal)
    if (!gathered) return false
    if ('error' in gathered) {
      onError(gathered.error)
      return false
    }
    const matching = gathered.pages.urls.filter((url) => urlMatches(url, urlFilter))
    const { undated } = gathered.pages
    if (matching.length === 0) {
      const nothing = 'No articles match, so there is nothing to quote.'
      onError(undated ? `${nothing} ${UNDATED_WARNING}` : nothing)
      return false
    }

    setPhase({ name: 'quoting' })
    const urls = matching.slice(0, MAX_EXPORT_URLS)
    const max = formatCount(MAX_EXPORT_URLS)
    const warnings: string[] = []
    if (matching.length > MAX_EXPORT_URLS) {
      warnings.push(`More than ${max} articles match. Only the first ${max} can be bought at once.`)
    }
    if (undated) warnings.push(UNDATED_WARNING)
    const earlier = await earlierPurchaseWarning(urls, signal)
    if (signal.aborted) return false
    if (earlier) warnings.push(earlier)
    const question = `Request a quote for ${formatCount(urls.length)} ${urls.length === 1 ? 'article' : 'articles'}?`
    if (warnings.length > 0 && !window.confirm([...warnings, question].join('\n\n'))) return false

    const quote = await postUrls('/api/exports', urls)
    if (signal.aborted) return false
    if ('error' in quote) {
      onError(quote.error)
      return false
    }
    router.push(`/exports/${encodeURIComponent(String(quote.data.id))}`)
    return true
  }

  /**
   * Requests a quote for the result set whose first pages are `loaded`, keeping URLs that contain
   * `urlFilter`.
   */
  async function run(loaded: ResultPages, urlFilter: string) {
    const controller = new AbortController()
    running.current = controller
    const opened = await requestQuote(loaded, urlFilter, controller.signal)
    // While the export opens, stay busy: a second press would request a second quote.
    if (!opened && !controller.signal.aborted) setPhase(null)
  }

  return { step, run, stop }
}
