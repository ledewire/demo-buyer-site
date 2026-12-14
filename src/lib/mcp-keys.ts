import type { CompanyMachineUserMcpKey, McpApiKey, McpApiKeyCreateRequest } from '@ledewire/node'

/** A Scope a buyer MCP key can be created with; store scopes are never issued from this site. */
export type McpKeyScope = CompanyMachineUserMcpKey['scopes'][number]

/**
 * The Scopes a new MCP key may carry, for a Buyer's own keys and a Machine user's alike.
 * Shared by the routes and the create forms.
 */
export const MCP_KEY_SCOPES: readonly McpKeyScope[] = ['mcp:search', 'mcp:purchase']

export function isMcpKeyScope(value: unknown): value is McpKeyScope {
  return MCP_KEY_SCOPES.includes(value as McpKeyScope)
}

type ScopeFlags = Pick<
  McpApiKey,
  'can_search' | 'can_purchase' | 'can_manage_content' | 'can_read_analytics'
>

/**
 * A Buyer's MCP key carries its Scopes as flags; this names them the way the rest of the site
 * (and the MCP server's challenges) do. Store scopes are included so a key OAuth minted for a
 * store still shows what it can do.
 */
export function mcpKeyScopes(key: ScopeFlags): string[] {
  const scopes: [boolean, string][] = [
    [key.can_search, 'mcp:search'],
    [key.can_purchase, 'mcp:purchase'],
    [key.can_manage_content, 'mcp:manage_content'],
    [key.can_read_analytics, 'mcp:analytics'],
  ]
  return scopes.filter(([on]) => on).map(([, scope]) => scope)
}

/** A Buyer's MCP key as the API Keys page lists it. */
export interface McpKeyRow {
  id: string
  label: string
  /** The public key id an MCP client presents with its secret. */
  key: string
  scopes: string[]
  /** The Store a store-scoped key (one OAuth minted for a seller) is bound to. */
  store_id: string | null
  /** That Store's name; null when the key has no Store, or the Store has no name. */
  store_name: string | null
  created_at: string
  last_used_at: string | null
}

export function toMcpKeyRow(key: McpApiKey): McpKeyRow {
  return {
    id: key.id,
    label: key.label,
    key: key.key,
    scopes: mcpKeyScopes(key),
    store_id: key.store_id ?? null,
    store_name: key.store_name ?? null,
    created_at: key.created_at,
    last_used_at: key.last_used_at ?? null,
  }
}

/**
 * The create-request flags for the chosen buyer Scopes. Both are always sent: the API defaults
 * `can_search` to true, so leaving it out would grant a scope the Buyer unchecked.
 */
export function mcpKeyFlags(
  scopes: readonly McpKeyScope[],
): Pick<McpApiKeyCreateRequest, 'can_search' | 'can_purchase'> {
  return {
    can_search: scopes.includes('mcp:search'),
    can_purchase: scopes.includes('mcp:purchase'),
  }
}
