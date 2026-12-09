import { NextRequest, NextResponse } from 'next/server'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'
import { ledewireErrorResponse } from '@/lib/route-errors'
import { MCP_KEY_SCOPES, isMcpKeyScope, mcpKeyFlags, toMcpKeyRow } from '@/lib/mcp-keys'

/**
 * Creates an MCP key for the signed-in Buyer. Only the buyer Scopes are accepted: store-scoped
 * keys are seller credentials, which this site doesn't issue.
 */
export async function POST(request: NextRequest) {
  const authResult = await requireAuthForRoute()
  if (authResult instanceof NextResponse) return authResult

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { label, scopes } = (body ?? {}) as { label?: unknown; scopes?: unknown }
  if (typeof label !== 'string' || !label.trim()) {
    return NextResponse.json({ error: 'label is required' }, { status: 400 })
  }
  if (!Array.isArray(scopes) || scopes.length === 0 || !scopes.every(isMcpKeyScope)) {
    return NextResponse.json(
      { error: `scopes must be one or more of ${MCP_KEY_SCOPES.join(', ')}` },
      { status: 400 },
    )
  }

  try {
    const client = await createBuyerClient()
    const created = await client.user.mcpKeys.create({
      label: label.trim(),
      ...mcpKeyFlags(scopes),
    })
    // Returned as a list row, so the page can list the key without asking again. The API's
    // create response carries no timestamps: the key was created just now and never used.
    const { secret, ...key } = created
    const row = toMcpKeyRow({ ...key, created_at: new Date().toISOString(), last_used_at: null })
    // The secret is returned once; no cache may keep a copy.
    return NextResponse.json(
      { ...row, secret },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return ledewireErrorResponse(err, 'mcp-keys POST')
  }
}
