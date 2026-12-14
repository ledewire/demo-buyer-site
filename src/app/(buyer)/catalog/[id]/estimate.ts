import type { AcquisitionEstimateResponse } from '@ledewire/node'
import { MAX_ESTIMATE_URLS, MAX_EXPORT_URLS } from '@/lib/export-urls'
import { formatMicrosAsDollars } from '@/lib/format'

/** The average price of a sample of articles, as `POST /api/estimates` answers it. */
export type PriceEstimate = AcquisitionEstimateResponse

/** What the overview says about price: the figures, and a warning when some can't be bought. */
export interface PriceLabel {
  price: string
  warning: string | null
}

/** At most 50 of `urls`, spread evenly from the first to near the last. */
export function sampleUrls(urls: string[]): string[] {
  if (urls.length <= MAX_ESTIMATE_URLS) return urls
  const step = urls.length / MAX_ESTIMATE_URLS
  return Array.from({ length: MAX_ESTIMATE_URLS }, (_, i) => urls[Math.floor(i * step)])
}

/**
 * About what `count` matching articles cost: the average × the count × the share of the sample
 * that had a price. Past 10,000 it counts 10,000, the most one quote can hold.
 */
export function roughTotalMicros(estimate: PriceEstimate, count: number): number {
  const { average_price_micros, priced_count, unpriced_count } = estimate
  const sampled = priced_count + unpriced_count
  if (average_price_micros === null || sampled === 0) return 0
  return (average_price_micros * Math.min(count, MAX_EXPORT_URLS) * priced_count) / sampled
}

/**
 * The overview's price for `count` matching articles, from `estimate` (null when it failed). The
 * total shows only when the count is `complete`, since a count that may grow would understate it.
 */
export function priceLabel(
  estimate: PriceEstimate | null,
  count: number,
  complete: boolean,
): PriceLabel {
  if (!estimate || estimate.average_price_micros === null) {
    return { price: 'Price unavailable', warning: null }
  }
  const average = `about ${formatMicrosAsDollars(estimate.average_price_micros)} per article`
  const total = complete
    ? ` · about ${formatMicrosAsDollars(roughTotalMicros(estimate, count))} in all`
    : ''
  return {
    price: `${average}${total} (estimate)`,
    warning: estimate.unpriced_count > 0 ? 'Some articles may not be available to buy.' : null,
  }
}
