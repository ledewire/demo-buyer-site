import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { AuthError, LedewireError } from '@ledewire/node'

vi.mock('@/lib/route-auth', () => ({ requireAuthForRoute: vi.fn() }))
vi.mock('@/lib/ledewire', () => import('@/__mocks__/ledewire-client'))

import { POST } from './route'
import { requireAuthForRoute } from '@/lib/route-auth'
import { mockPurchases } from '@/__mocks__/ledewire-client'

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/purchases/matches', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
}

/** Sets the Buyer's purchase history: one purchase per `[URL, status]`. */
function bought(...purchases: [url: string | null, status?: string][]) {
  mockPurchases.list.mockResolvedValue(
    purchases.map(([resource_url, status = 'completed'], i) => ({
      id: `p-${i}`,
      content: { title: 'Secret title', resource_url },
      status,
    })) as never,
  )
}

describe('POST /api/purchases/matches', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuthForRoute).mockResolvedValue({})
  })

  it('counts the URLs the Buyer has already bought, and returns only the count', async () => {
    bought(['https://a.example/1'], ['https://a.example/1'], ['https://a.example/9'])
    const res = await post({ urls: ['https://a.example/1', 'https://a.example/2'] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ count: 1 })
  })

  it.each([
    ['a leading www.', 'https://www.a.example/1'],
    ['the query string', 'https://a.example/1?utm=x'],
    ['the fragment', 'https://a.example/1#top'],
    ['http or https', 'http://a.example/1'],
  ])('ignores %s when matching', async (_label, url) => {
    bought([url])
    expect(await (await post({ urls: ['https://a.example/1'] })).json()).toEqual({ count: 1 })

    bought(['https://a.example/1'])
    expect(await (await post({ urls: [url] })).json()).toEqual({ count: 1 })
  })

  it.each(['pending', 'failed', 'reverted', 'refunded'])(
    "doesn't count a %s purchase",
    async (status) => {
      bought(['https://a.example/1', status])
      expect(await (await post({ urls: ['https://a.example/1'] })).json()).toEqual({ count: 0 })
    },
  )

  it('counts a work once, however many of its addresses are given', async () => {
    bought(['https://a.example/1'])
    const res = await post({ urls: ['https://a.example/1', 'https://www.a.example/1?x=y'] })
    expect(await res.json()).toEqual({ count: 1 })
  })

  it('returns 401 when not authenticated', async () => {
    vi.mocked(requireAuthForRoute).mockResolvedValue(
      NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) as never,
    )
    expect((await post({ urls: ['https://a.example/1'] })).status).toBe(401)
    expect(mockPurchases.list).not.toHaveBeenCalled()
  })

  it.each([
    ['invalid JSON', '{nope'],
    ['missing urls', {}],
    ['empty urls', { urls: [] }],
    ['a non-http URL', { urls: ['javascript:alert(1)'] }],
    ['too many urls', { urls: Array(10_001).fill('https://a.example/1') }],
  ])('rejects %s', async (_label, body) => {
    expect((await post(body)).status).toBe(400)
    expect(mockPurchases.list).not.toHaveBeenCalled()
  })

  it.each([
    [401, new AuthError('expired')],
    [503, new LedewireError('down', 503)],
    [500, new Error('boom')],
  ])('returns %i when the purchase history fails with %s', async (status, err) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPurchases.list.mockRejectedValue(err)
    expect((await post({ urls: ['https://a.example/1'] })).status).toBe(status)
  })

  it('skips purchases without a usable URL', async () => {
    bought([null], ['not a url'], ['https://a.example/1'])
    expect(await (await post({ urls: ['https://a.example/1'] })).json()).toEqual({ count: 1 })
  })
})
