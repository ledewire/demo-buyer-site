import { NextRequest, NextResponse } from 'next/server'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'
import { listItems } from '@/lib/list-items'
import { ledewireErrorResponse } from '@/lib/route-errors'
import { readExportUrls } from '@/lib/export-urls'
import { isWebUrl } from '@/lib/web-url'

/**
 * What identifies the work at a URL: its host and path. The API treats addresses that differ
 * only in `www.`, the query string or the fragment as one work; whether it is http or https
 * doesn't matter here either.
 */
function workKey(url: string): string {
  const { host, pathname } = new URL(url)
  return host.replace(/^www\./, '') + pathname
}

/**
 * How many of the works at the given URLs the Buyer has already bought. Only the count goes to the
 * browser: the purchase history it is read from is unpaginated and can be very large.
 */
export async function POST(request: NextRequest) {
  const authResult = await requireAuthForRoute()
  if (authResult instanceof NextResponse) return authResult

  const body = await readExportUrls(request)
  if ('error' in body) return NextResponse.json(body, { status: 400 })

  try {
    const client = await createBuyerClient()
    const asked = new Set(body.urls.map(workKey))
    const bought = new Set<string>()
    for (const { status, content } of listItems(await client.purchases.list())) {
      if (status === 'completed' && isWebUrl(content.resource_url)) {
        bought.add(workKey(content.resource_url))
      }
    }
    return NextResponse.json({ count: asked.intersection(bought).size })
  } catch (err) {
    return ledewireErrorResponse(err, 'purchases matches POST')
  }
}
