import type { NextRequest } from 'next/server'
import { isWebUrl } from './web-url'

/** The most articles one export can hold. */
export const MAX_EXPORT_URLS = 10_000

/** Reads the `urls` of a request about an export: the list, or why it isn't one. */
export async function readExportUrls(
  request: NextRequest,
): Promise<{ urls: string[] } | { error: string }> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return { error: 'Invalid JSON body' }
  }

  const { urls } = (body ?? {}) as { urls?: unknown }
  if (!Array.isArray(urls) || urls.length === 0) return { error: 'urls must be a non-empty array' }
  if (urls.length > MAX_EXPORT_URLS) {
    return { error: `A Selection may hold at most ${MAX_EXPORT_URLS} URLs` }
  }
  if (!urls.every(isWebUrl)) return { error: 'Every URL must be an http(s) URL' }
  return { urls }
}
