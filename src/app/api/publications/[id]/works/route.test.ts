import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mockListWorks = vi.fn()

vi.mock('@/lib/route-auth', () => ({ requireAuthForRoute: vi.fn() }))
vi.mock('@/lib/ledewire', () => ({ createBuyerClient: vi.fn() }))
vi.mock('@/lib/config', () => ({ config: { ledewireBaseUrl: 'https://api.example' } }))
vi.mock('@/lib/session', () => ({
  getSession: async () => ({
    accessToken: 'buyer-token',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
  }),
}))

import { GET } from './route'
import { LedewireError } from '@ledewire/node'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'

function call(query = '') {
  return GET(new NextRequest(`http://localhost/api/publications/pub-1/works${query}`), {
    params: Promise.resolve({ id: 'pub-1' }),
  })
}

describe('GET /api/publications/[id]/works', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuthForRoute).mockResolvedValue({})
    vi.mocked(createBuyerClient).mockResolvedValue({
      publications: { listWorks: mockListWorks },
    } as never)
  })

  it('returns 401 when not authenticated', async () => {
    vi.mocked(requireAuthForRoute).mockResolvedValue(
      NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) as never,
    )
    const res = await call()
    expect(res.status).toBe(401)
  })

  it('passes date range and cursor through', async () => {
    const page = { publication_id: 'pub-1', works: [], next_cursor: null, date_filter: 'applied' }
    mockListWorks.mockResolvedValue(page)
    const res = await call('?from=2026-01-01&to=2026-01-31&cursor=abc')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(page)
    expect(mockListWorks).toHaveBeenCalledWith('pub-1', {
      from: '2026-01-01',
      to: '2026-01-31',
      cursor: 'abc',
      limit: 1000,
    })
  })

  it('passes page_kind through to the SDK', async () => {
    mockListWorks.mockResolvedValue({ works: [] })
    const res = await call('?page_kind=section_index')
    expect(res.status).toBe(200)
    expect(mockListWorks).toHaveBeenCalledWith(
      'pub-1',
      expect.objectContaining({ page_kind: 'section_index' }),
    )
  })

  it('rejects a page_kind the SDK does not allow', async () => {
    const res = await call('?page_kind=blog')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: expect.stringMatching(/page_kind/) })
    expect(mockListWorks).not.toHaveBeenCalled()
  })

  it('omits empty params', async () => {
    mockListWorks.mockResolvedValue({ works: [] })
    await call('?from=&to=')
    expect(mockListWorks).toHaveBeenCalledWith('pub-1', {
      from: undefined,
      to: undefined,
      cursor: undefined,
      limit: 1000,
    })
  })

  it('rejects malformed dates', async () => {
    const res = await call('?from=01/01/2026')
    expect(res.status).toBe(400)
    expect(mockListWorks).not.toHaveBeenCalled()
  })

  it('surfaces rate limiting as 429', async () => {
    mockListWorks.mockRejectedValue(
      new LedewireError('slow down', 429, undefined, undefined, undefined, 35),
    )
    const res = await call()
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('35')
  })

  // Unsigned requests share one small rate limit between every customer. Runs the real SDK
  // client, so it fails if an upgrade stops signing the request.
  it("lists works with the Buyer's token", async () => {
    const actual = await vi.importActual<typeof import('@/lib/ledewire')>('@/lib/ledewire')
    vi.mocked(createBuyerClient).mockImplementation(actual.createBuyerClient)
    const fetchMock = vi.fn(async () => Response.json({ works: [], next_cursor: null }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await call()
    vi.unstubAllGlobals()

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://api.example/v1/publications/pub-1/works?limit=1000',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer buyer-token' }),
      }),
    )
  })
})
