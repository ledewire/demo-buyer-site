import { NextRequest, NextResponse } from 'next/server'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'
import { ledewireErrorResponse } from '@/lib/route-errors'
import { MCP_KEY_SCOPES, isMcpKeyScope } from '@/lib/machine-users'
import { mcpKeyFlags, mcpKeyScopes, toMcpKeyRow } from '@/lib/mcp-keys'

/** The signed-in Buyer's MCP keys, OAuth-minted ones included. */
export async function GET() {
  const authResult = await requireAuthForRoute()
  if (authResult instanceof NextResponse) return authResult

  try {
    const client = await createBuyerClient()
    const keys = await client.user.mcpKeys.list()
    return NextResponse.json(keys.map(toMcpKeyRow))
  } catch (err) {
    return ledewireErrorResponse(err, 'mcp-keys GET')
  }
}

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
    // The secret is returned once; no cache may keep a copy.
    return NextResponse.json(
      {
        id: created.id,
        key: created.key,
        secret: created.secret,
        label: created.label,
        scopes: mcpKeyScopes(created),
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return ledewireErrorResponse(err, 'mcp-keys POST')
  }
}
