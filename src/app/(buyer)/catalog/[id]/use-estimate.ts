'use client'

import { useEffect, useEffectEvent, useState } from 'react'
import { sampleUrls, type PriceEstimate } from './estimate'

/** How long typing in "Filter by URL" must pause before the price is estimated again. */
const TYPING_PAUSE_MS = 400

/** `value`, once it has stayed the same for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** POSTs `urls` for an estimate; resolves to it, or null when it failed. */
async function requestEstimate(urls: string[], signal: AbortSignal): Promise<PriceEstimate | null> {
  try {
    const res = await fetch('/api/estimates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls }),
      signal,
    })
    return res.ok ? ((await res.json()) as PriceEstimate) : null
  } catch {
    return null
  }
}

/**
 * The estimated price of the articles in result set `resultsId` that match `urlFilter`, priced
 * from a sample of `matchingUrls` once `ready` says the first screen is in. Each result set and
 * filter text is priced once: undefined while it is being priced, or while typing in the filter
 * hasn't paused, so a price never sits beside a count it wasn't priced for; null when pricing
 * failed. Nothing is priced while `ready` is false or nothing matches.
 */
export function useEstimate({
  resultsId,
  urlFilter,
  matchingUrls,
  ready,
}: {
  resultsId: number | null
  urlFilter: string
  matchingUrls: string[]
  ready: boolean
}): PriceEstimate | null | undefined {
  const settledFilter = useSettled(urlFilter, TYPING_PAUSE_MS)
  const key = ready && resultsId !== null ? `${resultsId}\n${settledFilter}` : null
  const [estimates, setEstimates] = useState(new Map<string, PriceEstimate | null>())

  // The sample is taken when the key is first priced; pages loaded after it don't re-price it.
  const sample = useEffectEvent(() => sampleUrls(matchingUrls))

  useEffect(() => {
    if (key === null || estimates.has(key)) return
    const urls = sample()
    if (urls.length === 0) return
    const controller = new AbortController()
    requestEstimate(urls, controller.signal).then((estimate) => {
      if (!controller.signal.aborted) setEstimates((prev) => new Map(prev).set(key, estimate))
    })
    // New results or a new filter text stop the old request; its answer is never shown.
    return () => controller.abort()
  }, [key, estimates])

  if (key === null || settledFilter !== urlFilter) return undefined
  return estimates.get(key)
}
