import { describe, it, expect } from 'vitest'
import { mcpKeyScopes, mcpKeyFlags, toMcpKeyRow } from './mcp-keys'

const NONE = {
  can_search: false,
  can_purchase: false,
  can_manage_content: false,
  can_read_analytics: false,
}

describe('mcpKeyScopes', () => {
  it('names a buyer key’s flags as scopes', () => {
    expect(mcpKeyScopes({ ...NONE, can_search: true })).toEqual(['mcp:search'])
    expect(mcpKeyScopes({ ...NONE, can_search: true, can_purchase: true })).toEqual([
      'mcp:search',
      'mcp:purchase',
    ])
  })

  it('names a store-scoped key’s seller flags too', () => {
    expect(
      mcpKeyScopes({
        ...NONE,
        can_search: true,
        can_manage_content: true,
        can_read_analytics: true,
      }),
    ).toEqual(['mcp:search', 'mcp:manage_content', 'mcp:analytics'])
  })

  it('returns no scopes for a key with no flags', () => {
    expect(mcpKeyScopes(NONE)).toEqual([])
  })
})

describe('mcpKeyFlags', () => {
  it('sets both buyer flags explicitly, so the API’s defaults never apply', () => {
    expect(mcpKeyFlags(['mcp:purchase'])).toEqual({ can_search: false, can_purchase: true })
    expect(mcpKeyFlags(['mcp:search'])).toEqual({ can_search: true, can_purchase: false })
    expect(mcpKeyFlags(['mcp:search', 'mcp:purchase'])).toEqual({
      can_search: true,
      can_purchase: true,
    })
  })
})

describe('toMcpKeyRow', () => {
  it('lists a key by its label, scopes and store binding', () => {
    expect(
      toMcpKeyRow({
        ...NONE,
        id: 'k-1',
        label: 'Claude',
        key: 'mcp_abc',
        can_search: true,
        can_manage_content: true,
        store_id: 'store-1',
        store_name: 'Daily Planet',
        created_at: '2026-01-02T00:00:00Z',
        last_used_at: '2026-02-03T00:00:00Z',
      }),
    ).toEqual({
      id: 'k-1',
      label: 'Claude',
      key: 'mcp_abc',
      scopes: ['mcp:search', 'mcp:manage_content'],
      store_id: 'store-1',
      store_name: 'Daily Planet',
      created_at: '2026-01-02T00:00:00Z',
      last_used_at: '2026-02-03T00:00:00Z',
    })
  })

  it('reads a missing store binding and last use as null', () => {
    const row = toMcpKeyRow({
      ...NONE,
      id: 'k-1',
      label: 'ci',
      key: 'mcp_abc',
      can_search: true,
      created_at: '2026-01-02T00:00:00Z',
    })
    expect(row.store_id).toBeNull()
    expect(row.store_name).toBeNull()
    expect(row.last_used_at).toBeNull()
  })
})
