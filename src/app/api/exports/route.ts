import { NextRequest, NextResponse } from 'next/server'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'
import { ledewireErrorResponse } from '@/lib/route-errors'
import { readExportUrls } from '@/lib/export-urls'

export async function POST(request: NextRequest) {
  const authResult = await requireAuthForRoute()
  if (authResult instanceof NextResponse) return authResult

  const body = await readExportUrls(request)
  if ('error' in body) return NextResponse.json(body, { status: 400 })

  try {
    const client = await createBuyerClient()
    const acquisition = await client.acquisitions.create({ urls: body.urls })
    return NextResponse.json(acquisition, { status: 201 })
  } catch (err) {
    return ledewireErrorResponse(err, 'exports POST')
  }
}
