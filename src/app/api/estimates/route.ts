import { NextRequest, NextResponse } from 'next/server'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'
import { ledewireErrorResponse } from '@/lib/route-errors'
import { MAX_ESTIMATE_URLS, readExportUrls } from '@/lib/export-urls'

/**
 * Estimates the average price of a sample of works, as a quote would price them. Nothing is
 * reserved or sold at it; the quote from `POST /api/exports` is what binds.
 */
export async function POST(request: NextRequest) {
  const authResult = await requireAuthForRoute()
  if (authResult instanceof NextResponse) return authResult

  const body = await readExportUrls(
    request,
    MAX_ESTIMATE_URLS,
    `An estimate prices at most ${MAX_ESTIMATE_URLS} URLs`,
  )
  if ('error' in body) return NextResponse.json(body, { status: 400 })

  try {
    const client = await createBuyerClient()
    const { average_price_micros, priced_count, unpriced_count } =
      await client.acquisitions.estimate(body.urls)
    return NextResponse.json({ average_price_micros, priced_count, unpriced_count })
  } catch (err) {
    return ledewireErrorResponse(err, 'estimates POST')
  }
}
