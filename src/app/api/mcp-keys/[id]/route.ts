import { NextResponse } from 'next/server'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'
import { ledewireErrorResponse } from '@/lib/route-errors'

interface Params {
  params: Promise<{ id: string }>
}

/** Revokes one of the signed-in Buyer's MCP keys. */
export async function DELETE(_request: Request, { params }: Params) {
  const authResult = await requireAuthForRoute()
  if (authResult instanceof NextResponse) return authResult

  const { id } = await params

  try {
    const client = await createBuyerClient()
    await client.user.mcpKeys.revoke(id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return ledewireErrorResponse(err, 'mcp-keys DELETE')
  }
}
