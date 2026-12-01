'use client'

import type { CompanyMachineUserBuyerKey, CompanyMachineUserMcpKey } from '@ledewire/node'
import KeyManager, { type KeyManagerConfig, type KeyRow } from '@/components/KeyManager'
import { MCP_KEY_SCOPES } from '@/lib/machine-users'

type ListedFields = 'id' | 'key' | 'created_at' | 'last_used_at'

/** The fields a Machine user's Buyer key shows in the list. */
export type BuyerMachineKey = Pick<CompanyMachineUserBuyerKey, ListedFields | 'name'>

/** The fields a Machine user's MCP key shows in the list. */
export type McpMachineKey = Pick<CompanyMachineUserMcpKey, ListedFields | 'label' | 'scopes'>

const VERBS = { open: 'Issue key', submit: 'Issue', busy: 'Issuing…' }

const KINDS: Record<Props['kind'], KeyManagerConfig> = {
  buyer: {
    title: 'Buyer keys',
    nameField: 'name',
    nameLabel: 'Key name',
    scopeOptions: null,
    verbs: VERBS,
  },
  mcp: {
    title: 'MCP keys',
    nameField: 'label',
    nameLabel: 'Label',
    scopeOptions: MCP_KEY_SCOPES,
    verbs: VERBS,
  },
}

function toRow(key: BuyerMachineKey | McpMachineKey): KeyRow {
  const { id, key: publicKey, created_at, last_used_at } = key
  return 'label' in key
    ? { id, name: key.label, key: publicKey, scopes: key.scopes, created_at, last_used_at }
    : { id, name: key.name, key: publicKey, created_at, last_used_at }
}

type Props = {
  /** The collection route: POST issues a key, DELETE `${apiPath}/<key id>` revokes one. */
  apiPath: string
} & (
  { kind: 'buyer'; initialKeys: BuyerMachineKey[] } | { kind: 'mcp'; initialKeys: McpMachineKey[] }
)

/** Lists, issues and revokes a Machine user's keys of one kind. */
export default function MachineKeyManager({ kind, apiPath, initialKeys }: Props) {
  return (
    <KeyManager<BuyerMachineKey | McpMachineKey>
      // eslint-disable-next-line security/detect-object-injection -- kind is the 'buyer' | 'mcp' prop
      config={KINDS[kind]}
      apiPath={apiPath}
      initialKeys={initialKeys}
      toRow={toRow}
    />
  )
}
