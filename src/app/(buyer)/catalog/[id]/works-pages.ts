import type { PublicationWorkListResponse } from '@ledewire/node'
import { retryAfterSeconds } from '@/lib/search'
import type { PageKind } from '@/lib/work-labels'

/** A Page kind to keep, or `''` for every kind. */
export type PageKindFilter = PageKind | ''

/** The filters a page of works was loaded with; the pages after it must send the same ones. */
export interface WorksFilters {
  from: string
  to: string
  pageKind: PageKindFilter
}

/** No date range and every page kind. */
export const NO_FILTERS: WorksFilters = { from: '', to: '', pageKind: '' }

/** Whether `filters` narrow the results by date or page kind. */
export function isFiltered(filters: WorksFilters): boolean {
  return Boolean(filters.from || filters.to || filters.pageKind)
}

/** A local calendar date as a date input holds it: `YYYY-MM-DD`. */
function dateInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * What a publication's page opens on: articles from three calendar months before `today` to
 * `today`, in the Buyer's local dates. Where that day doesn't exist three months back (31 May),
 * the range starts on that month's last day.
 */
export function openingFilters(today: Date): WorksFilters {
  const year = today.getFullYear()
  const month = today.getMonth() - 3
  const lastDay = new Date(year, month + 1, 0).getDate()
  const from = new Date(year, month, Math.min(today.getDate(), lastDay))
  return { from: dateInputValue(from), to: dateInputValue(today), pageKind: 'article' }
}

/**
 * A page of works, or the message to show the Buyer when it couldn't be loaded, with the seconds
 * to wait before asking again when that was a rate limit.
 */
export type PageResult =
  { page: PublicationWorkListResponse } | { error: string; retryAfter?: number }

/** Fetches one page of a publication's works. Never throws: a failure comes back as its message. */
export async function requestPage(
  publicationId: string,
  filters: WorksFilters,
  cursor?: string,
  signal?: AbortSignal,
): Promise<PageResult> {
  const qs = new URLSearchParams()
  if (filters.from) qs.set('from', filters.from)
  if (filters.to) qs.set('to', filters.to)
  if (filters.pageKind) qs.set('page_kind', filters.pageKind)
  if (cursor) qs.set('cursor', cursor)
  const query = qs.toString()
  try {
    const res = await fetch(
      `/api/publications/${encodeURIComponent(publicationId)}/works${query ? `?${query}` : ''}`,
      { signal },
    )
    const data = await res.json()
    if (res.ok) return { page: data as PublicationWorkListResponse }
    if (res.status === 429) {
      return {
        error: 'Too many requests — wait a moment and try again.',
        retryAfter: retryAfterSeconds(res.headers.get('Retry-After')),
      }
    }
    return { error: data.error ?? 'Failed to load articles' }
  } catch {
    return { error: 'Network error — please try again' }
  }
}

/** The first page a publication opens on, and the filters it was loaded with. */
export interface OpeningPage {
  result: PageResult
  filters: WorksFilters
  /**
   * Whether the opening date range was dropped: the publication has no modification dates, so a
   * date range would have shown nothing.
   */
  datesDropped: boolean
}

/**
 * Loads the first page with `opening`. A publication without modification dates answers a date
 * range with no works at all, so then it asks once more without the dates.
 */
export async function requestOpeningPage(
  publicationId: string,
  opening: WorksFilters,
  signal?: AbortSignal,
): Promise<OpeningPage> {
  const result = await requestPage(publicationId, opening, undefined, signal)
  const empty =
    'page' in result &&
    result.page.date_filter === 'unsupported' &&
    result.page.works.length === 0 &&
    !result.page.next_cursor
  if (!empty || signal?.aborted) return { result, filters: opening, datesDropped: false }

  const undated = { ...opening, from: '', to: '' }
  return {
    result: await requestPage(publicationId, undated, undefined, signal),
    filters: undated,
    datesDropped: true,
  }
}

/** A short first screen of new results is filled from the pages after it until it has this many works… */
export const FIRST_SCREEN_WORKS = 20
/** …or has read this many pages, whichever comes first. */
export const FIRST_SCREEN_PAGES = 5

/** Whether a work's URL contains the "Filter by URL" text; blank text keeps every URL. */
export function urlMatches(url: string, text: string): boolean {
  return url.toLowerCase().includes(text.trim().toLowerCase())
}
