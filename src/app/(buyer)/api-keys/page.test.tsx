import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT')
  }),
}))
vi.mock('@/lib/auth', () => ({ requireAuth: vi.fn() }))
vi.mock('@/lib/ledewire', () => import('@/__mocks__/ledewire-client'))
vi.mock('@/lib/config', () => ({ config: { ledewireBaseUrl: 'https://api.example.test' } }))

import { redirect } from 'next/navigation'
import { AuthError, LedewireError } from '@ledewire/node'
import ApiKeysPage from './page'
import {
  mockUserApiKeys,
  mockUserMcpKeys,
  mockUserPaymentKeys,
  mockUserSpendCap,
} from '@/__mocks__/ledewire-client'

describe('ApiKeysPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUserApiKeys.list.mockResolvedValue([])
    mockUserMcpKeys.list.mockResolvedValue([])
    mockUserPaymentKeys.list.mockResolvedValue([])
    mockUserSpendCap.get.mockResolvedValue({
      cap_cents: 1500,
      spend_window_timezone: 'UTC',
      spent_cents: 0,
      remaining_cents: 1500,
      resets_at: '2026-11-09T00:00:00Z',
      bulk_exempt: false,
      company_name: null,
    })
  })

  it("shows the Buyer's daily agent budget read from the spend cap", async () => {
    render(await ApiKeysPage())
    expect(screen.getByRole('heading', { name: /daily agent budget/i })).toBeInTheDocument()
    expect(screen.getByText('$15.00')).toBeInTheDocument()
    expect(mockUserSpendCap.get).toHaveBeenCalled()
  })

  it("shows the Buyer's Payment keys, with the Buyer's guidance", async () => {
    mockUserPaymentKeys.list.mockResolvedValue([
      {
        id: 'pk-1',
        name: 'research-agent',
        public_key: 'A'.repeat(43),
        created_by_user_id: null,
        created_at: '2026-03-01T12:00:00Z',
        last_used_at: null,
      },
    ])
    render(await ApiKeysPage())
    expect(screen.getByRole('heading', { name: 'Payment keys' })).toBeInTheDocument()
    const table = screen.getByRole('table', { name: 'Payment keys' })
    expect(within(table).getByText('research-agent')).toBeInTheDocument()
    expect(screen.getByText('1 of 10')).toBeInTheDocument()
    expect(screen.getAllByText(/registerPaymentKey/).length).toBeGreaterThan(0)
  })

  it('shows separate API keys and MCP keys sections, each saying what its keys are for', async () => {
    render(await ApiKeysPage())
    const apiKeys = screen.getByRole('region', { name: 'API keys' })
    expect(within(apiKeys).getByText(/REST API and the SDK/)).toBeInTheDocument()
    expect(within(apiKeys).getByRole('button', { name: 'Create API key' })).toBeInTheDocument()
    const mcpKeys = screen.getByRole('region', { name: 'MCP keys' })
    expect(within(mcpKeys).getByText(/MCP clients such as Claude or VS Code/)).toBeInTheDocument()
    expect(within(mcpKeys).getByRole('button', { name: 'Create MCP key' })).toBeInTheDocument()
  })

  it("lists the Buyer's MCP keys with their scopes and store binding", async () => {
    mockUserMcpKeys.list.mockResolvedValue([
      {
        id: 'k-1',
        label: 'Claude Desktop',
        key: 'mcp_abc',
        can_search: true,
        can_purchase: true,
        can_manage_content: true,
        can_read_analytics: false,
        store_id: 'store-1',
        created_at: '2026-03-01T12:00:00Z',
        last_used_at: null,
      },
    ])
    render(await ApiKeysPage())
    const table = screen.getByRole('table', { name: 'MCP keys' })
    expect(within(table).getByText('Claude Desktop')).toBeInTheDocument()
    expect(
      within(table).getByText('mcp:search, mcp:purchase, mcp:manage_content'),
    ).toBeInTheDocument()
    expect(within(table).getByText('store-1')).toBeInTheDocument()
  })

  it('redirects to login when the spend cap read is unauthenticated', async () => {
    mockUserSpendCap.get.mockRejectedValue(new AuthError('expired'))
    await expect(ApiKeysPage()).rejects.toThrow('NEXT_REDIRECT')
    expect(redirect).toHaveBeenCalledWith('/login')
  })

  it('shows an inline message when the spend cap read fails', async () => {
    mockUserSpendCap.get.mockRejectedValue(new LedewireError('Service unavailable', 503))
    render(await ApiKeysPage())
    expect(screen.getByText('API error: Service unavailable')).toBeInTheDocument()
  })
})
