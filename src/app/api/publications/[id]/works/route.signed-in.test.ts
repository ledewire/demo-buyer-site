import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// The real SDK client, so this fails if an upgrade stops signing the request.
vi.mock('@/lib/session', () => ({
  getSession: vi.fn(async () => ({
    accessToken: 'buyer-token',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 60 * 60 * 1000,
  })),
}))
vi.mock('@/lib/config', () => ({ config: { ledewireBaseUrl: 'https://api.example' } }))

import { GET } from './route'

describe('GET /api/publications/[id]/works, through the SDK', () => {
  afterEach(() => vi.unstubAllGlobals())

  // Unsigned requests share one small rate limit between every customer.
  it("lists works with the Buyer's token", async () => {
    const fetchMock = vi.fn(async () => Response.json({ works: [], next_cursor: null }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await GET(new NextRequest('http://localhost/api/publications/pub-1/works'), {
      params: Promise.resolve({ id: 'pub-1' }),
    })

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://api.example/v1/publications/pub-1/works?limit=1000',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer buyer-token' }),
      }),
    )
  })
})
