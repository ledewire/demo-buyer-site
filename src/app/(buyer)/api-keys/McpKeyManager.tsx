'use client'

import KeyManager, { type KeyManagerConfig, type KeyRow } from '@/components/KeyManager'
import { MCP_KEY_SCOPES } from '@/lib/machine-users'
import type { McpKeyRow } from '@/lib/mcp-keys'

interface Props {
  initialKeys: McpKeyRow[]
  /** The MCP server's URL, shown beside a new key's credential. */
  mcpEndpoint: string
}

function toRow(key: McpKeyRow): KeyRow {
  return { ...key, name: key.label }
}

/** Lists, creates and revokes the signed-in Buyer's own MCP keys. */
export default function McpKeyManager({ initialKeys, mcpEndpoint }: Props) {
  const config: KeyManagerConfig = {
    title: 'MCP keys',
    description:
      'For MCP clients such as Claude or VS Code. Keys a client created when you connected it are listed here too.',
    nameField: 'label',
    nameLabel: 'Label',
    scopeOptions: MCP_KEY_SCOPES,
    defaultScopes: ['mcp:search'],
    showStore: initialKeys.some((k) => k.store_id),
    mcpEndpoint,
    verbs: { open: 'Create MCP key', submit: 'Create', busy: 'Creating…' },
  }
  return (
    <KeyManager
      config={config}
      apiPath="/api/mcp-keys"
      initialKeys={initialKeys}
      toRow={toRow}
      reloadAfterIssue
    />
  )
}
