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

/** Whether a work's URL contains the "Filter by URL" text; blank text keeps every URL. */
export function urlMatches(url: string, text: string): boolean {
  return url.toLowerCase().includes(text.trim().toLowerCase())
}
