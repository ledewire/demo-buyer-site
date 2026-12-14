import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { AuthError, LedewireError } from '@ledewire/node'

vi.mock('@/lib/route-auth', () => ({ requireAuthForRoute: vi.fn() }))
vi.mock('@/lib/ledewire', () => import('@/__mocks__/ledewire-client'))

import { POST } from './route'
import { requireAuthForRoute } from '@/lib/route-auth'
import { mockAcquisitions } from '@/__mocks__/ledewire-client'

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/estimates', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
}

const ESTIMATE = { average_price_micros: 52_000, priced_count: 48, unpriced_count: 2 }

describe('POST /api/estimates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuthForRoute).mockResolvedValue({})
  })

  it('estimates the average price of the URLs given', async () => {
    mockAcquisitions.estimate.mockResolvedValue(ESTIMATE)
    const urls = ['https://a.example/1', 'https://a.example/2']
    const res = await post({ urls })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(ESTIMATE)
    expect(mockAcquisitions.estimate).toHaveBeenCalledWith(urls)
  })

  it('takes 50 URLs, the most one estimate prices', async () => {
    mockAcquisitions.estimate.mockResolvedValue(ESTIMATE)
    expect((await post({ urls: Array(50).fill('https://a.example/1') })).status).toBe(200)
  })

  it('returns 401 when not authenticated', async () => {
    vi.mocked(requireAuthForRoute).mockResolvedValue(
      NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) as never,
    )
    expect((await post({ urls: ['https://a.example/1'] })).status).toBe(401)
    expect(mockAcquisitions.estimate).not.toHaveBeenCalled()
  })

  it.each([
    ['invalid JSON', '{nope'],
    ['missing urls', {}],
    ['empty urls', { urls: [] }],
    ['a non-http URL', { urls: ['javascript:alert(1)'] }],
    ['more than 50 urls', { urls: Array(51).fill('https://a.example/1') }],
  ])('rejects %s', async (_label, body) => {
    expect((await post(body)).status).toBe(400)
    expect(mockAcquisitions.estimate).not.toHaveBeenCalled()
  })

  it('passes on that prices could not be asked for just now', async () => {
    mockAcquisitions.estimate.mockRejectedValue(
      new LedewireError('try again', 503, undefined, 'estimate_unavailable'),
    )
    const res = await post({ urls: ['https://a.example/1'] })
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ type: 'estimate_unavailable' })
  })

  it.each([
    [401, new AuthError('expired')],
    [500, new Error('boom')],
  ])('returns %i when the estimate fails with %s', async (status, err) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockAcquisitions.estimate.mockRejectedValue(err)
    expect((await post({ urls: ['https://a.example/1'] })).status).toBe(status)
  })
})
