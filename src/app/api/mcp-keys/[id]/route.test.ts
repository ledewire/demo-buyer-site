import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const mockRevoke = vi.fn()

vi.mock('@/lib/route-auth', () => ({ requireAuthForRoute: vi.fn() }))
vi.mock('@/lib/ledewire', () => ({ createBuyerClient: vi.fn() }))
vi.mock('@ledewire/node', async (importOriginal) => {
  return await importOriginal<typeof import('@ledewire/node')>()
})

import { DELETE } from './route'
import { AuthError, ForbiddenError, NotFoundError } from '@ledewire/node'
import { requireAuthForRoute } from '@/lib/route-auth'
import { createBuyerClient } from '@/lib/ledewire'

function revoke(id = 'k-1') {
  return DELETE(new Request(`http://localhost/api/mcp-keys/${id}`, { method: 'DELETE' }), {
    params: Promise.resolve({ id }),
  })
}

describe('DELETE /api/mcp-keys/:id', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuthForRoute).mockResolvedValue({})
    vi.mocked(createBuyerClient).mockResolvedValue({
      user: { mcpKeys: { revoke: mockRevoke } },
    } as never)
  })

  it('revokes the key and returns ok', async () => {
    mockRevoke.mockResolvedValue(undefined)
    const res = await revoke()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(mockRevoke).toHaveBeenCalledWith('k-1')
  })

  it('returns 401 when not authenticated', async () => {
    vi.mocked(requireAuthForRoute).mockResolvedValue(
      NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) as never,
    )
    const res = await revoke()
    expect(res.status).toBe(401)
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing key', new NotFoundError('Key not found'), 404],
    ['a Machine user', new ForbiddenError('Machine users cannot'), 403],
    ['an expired session', new AuthError('expired'), 401],
  ])('passes %s through with its status', async (_label, err, status) => {
    mockRevoke.mockRejectedValue(err)
    const res = await revoke()
    expect(res.status).toBe(status)
  })

  it('returns 500 on an unexpected error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRevoke.mockRejectedValue(new Error('boom'))
    const res = await revoke()
    expect(res.status).toBe(500)
  })
})
