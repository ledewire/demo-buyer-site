import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mockList = vi.fn()
const mockCreate = vi.fn()

vi.mock('@/lib/route-auth', () => ({ requireAuthForRoute: vi.fn() }))
vi.mock('@/lib/ledewire', () => ({ createBuyerClient: vi.fn() }))
vi.mock('@ledewire/node', async (importOriginal) => {
  return await importOriginal<typeof import('@ledewire/node')>()
})

import { GET, POST } from './route'
import { AuthError, ForbiddenError, LedewireError } from '@ledewire/node'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'

const VALID = { label: 'Claude Desktop', scopes: ['mcp:search'] }

const FLAGS = {
  can_search: true,
  can_purchase: false,
  can_manage_content: false,
  can_read_analytics: false,
}

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/mcp-keys', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

function unauthenticated() {
  vi.mocked(requireAuthForRoute).mockResolvedValue(
    NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) as never,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuthForRoute).mockResolvedValue({})
  vi.mocked(createBuyerClient).mockResolvedValue({
    user: { mcpKeys: { list: mockList, create: mockCreate } },
  } as never)
})

describe('GET /api/mcp-keys', () => {
  it('returns 401 when not authenticated', async () => {
    unauthenticated()
    const res = await GET()
    expect(res.status).toBe(401)
    expect(mockList).not.toHaveBeenCalled()
  })

  it('lists the Buyer’s MCP keys with their scopes', async () => {
    mockList.mockResolvedValue([
      {
        ...FLAGS,
        can_purchase: true,
        id: 'k-1',
        label: 'Claude Desktop',
        key: 'mcp_abc',
        created_at: '2026-01-02T00:00:00Z',
        last_used_at: null,
      },
    ])
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([
      {
        id: 'k-1',
        label: 'Claude Desktop',
        key: 'mcp_abc',
        scopes: ['mcp:search', 'mcp:purchase'],
        store_id: null,
        created_at: '2026-01-02T00:00:00Z',
        last_used_at: null,
      },
    ])
  })

  it('passes a LedewireError status through', async () => {
    mockList.mockRejectedValue(new ForbiddenError('Machine users cannot'))
    const res = await GET()
    expect(res.status).toBe(403)
  })

  it('returns 500 on an unexpected error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockList.mockRejectedValue(new Error('boom'))
    const res = await GET()
    expect(res.status).toBe(500)
  })
})

describe('POST /api/mcp-keys', () => {
  it('returns 401 when not authenticated', async () => {
    unauthenticated()
    const res = await post(VALID)
    expect(res.status).toBe(401)
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('returns 400 for invalid JSON', async () => {
    const res = await post('not json')
    expect(res.status).toBe(400)
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it.each([
    ['a null body', null],
    ['a missing label', { scopes: ['mcp:search'] }],
    ['a non-string label', { label: 42, scopes: ['mcp:search'] }],
    ['a blank label', { label: '   ', scopes: ['mcp:search'] }],
    ['missing scopes', { label: 'ci' }],
    ['non-array scopes', { label: 'ci', scopes: 'mcp:search' }],
    ['empty scopes', { label: 'ci', scopes: [] }],
    ['a store scope', { label: 'ci', scopes: ['mcp:search', 'mcp:manage_content'] }],
    ['an unknown scope', { label: 'ci', scopes: ['mcp:everything'] }],
  ])('returns 400 for %s', async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toEqual(expect.any(String))
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('creates the key and returns its secret once, uncached', async () => {
    mockCreate.mockResolvedValue({
      ...FLAGS,
      id: 'k-1',
      key: 'mcp_abc',
      secret: 's3cret',
      label: 'Claude Desktop',
      store_id: null,
    })
    const res = await post({ label: '  Claude Desktop  ', scopes: ['mcp:search'] })
    expect(res.status).toBe(201)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mockCreate).toHaveBeenCalledWith({
      label: 'Claude Desktop',
      can_search: true,
      can_purchase: false,
    })
    expect(await res.json()).toEqual({
      id: 'k-1',
      key: 'mcp_abc',
      secret: 's3cret',
      label: 'Claude Desktop',
      scopes: ['mcp:search'],
    })
  })

  it('creates a purchase-only key without the API’s search default', async () => {
    mockCreate.mockResolvedValue({ ...FLAGS, can_search: false, can_purchase: true })
    await post({ label: 'ci', scopes: ['mcp:purchase'] })
    expect(mockCreate).toHaveBeenCalledWith({ label: 'ci', can_search: false, can_purchase: true })
  })

  it.each([
    ['a Machine user', new ForbiddenError('Machine users cannot'), 403],
    ['a duplicate label', new LedewireError('Label taken', 422), 422],
    ['an expired session', new AuthError('expired'), 401],
  ])('passes %s through with its status', async (_label, err, status) => {
    mockCreate.mockRejectedValue(err)
    const res = await post(VALID)
    expect(res.status).toBe(status)
  })

  it('returns 500 on an unexpected error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockCreate.mockRejectedValue(new Error('boom'))
    const res = await post(VALID)
    expect(res.status).toBe(500)
  })
})
