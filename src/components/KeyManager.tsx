'use client'

import { useId, useState } from 'react'
import { formatDate } from '@/lib/format'
import type { McpKeyScope } from '@/lib/mcp-keys'

/** A key as the list shows it; `name` is a Buyer key's name or an MCP key's label. */
export interface KeyRow {
  id: string
  name: string
  /** The public key id an agent presents with its secret. */
  key: string
  /** Every Scope the key carries, store scopes included; absent for a kind with none. */
  scopes?: readonly string[]
  /** The Store a store-scoped key is bound to. */
  store_id?: string | null
  /** That Store's name, shown in place of `store_id` when there is one. */
  store_name?: string | null
  created_at: string
  last_used_at: string | null
}

export interface KeyManagerConfig {
  /** Heads the section and labels its table. */
  title: string
  /** One line under the title saying what the keys are for. */
  description?: string
  /** The request field naming a key, and its form label. */
  nameField: 'name' | 'label'
  nameLabel: string
  /** The Scopes a new key may carry, at least one required; null when the kind has none. */
  scopeOptions: readonly McpKeyScope[] | null
  /** The Scopes the form starts with checked. */
  defaultScopes?: readonly McpKeyScope[]
  /** Adds a Store column for keys bound to a Store. */
  showStore?: boolean
  /** The MCP server's URL; when set, a new key is also shown as the `key:secret` an MCP client presents. */
  mcpEndpoint?: string
  /** Button text: opening the form, submitting it, and while submitting. */
  verbs: { open: string; submit: string; busy: string }
}

interface Props<T> {
  config: KeyManagerConfig
  /** The collection route: POST issues a key, DELETE `${apiPath}/<key id>` revokes one. */
  apiPath: string
  initialKeys: T[]
  /** Maps a key as the server lists it, or as POST returns it, to a list row. */
  toRow: (key: T) => KeyRow
}

const TH = 'px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider'

/** Lists, issues and revokes keys of one kind. */
export default function KeyManager<T>({ config, apiPath, initialKeys, toRow }: Props<T>) {
  const { title, description, nameField, nameLabel, scopeOptions, showStore, mcpEndpoint, verbs } =
    config
  const defaultScopes = config.defaultScopes ?? []
  const [keys, setKeys] = useState(() => initialKeys.map(toRow))
  // The new key's one-time secret, with the key id an agent presents alongside it.
  const [issued, setIssued] = useState<{ key: string; secret: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  // The chosen scopes, in scopeOptions order.
  const [scopes, setScopes] = useState<McpKeyScope[]>([...defaultScopes])
  const [issuing, setIssuing] = useState(false)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const titleId = useId()
  const secretHeadingId = useId()
  const nameInputId = useId()
  const scopesHintId = useId()
  const needsScope = scopeOptions !== null && scopes.length === 0
  // A label of only spaces is blank: the routes refuse it, so don't send it.
  const cannotIssue = needsScope || !name.trim()
  const credential = issued ? `${issued.key}:${issued.secret}` : ''

  function toggleScope(options: readonly McpKeyScope[], scope: McpKeyScope) {
    setScopes((prev) => options.filter((s) => (s === scope ? !prev.includes(s) : prev.includes(s))))
  }

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault()
    if (cannotIssue) return
    setError(null)
    setIssuing(true)
    try {
      const res = await fetch(apiPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scopeOptions ? { [nameField]: name, scopes } : { [nameField]: name }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Failed to issue key')
        return
      }
      setIssued({ key: data.key, secret: data.secret })
      setCopied(false)
      setShowForm(false)
      setName('')
      setScopes([...defaultScopes])
      setKeys((prev) => [...prev, toRow(data)])
    } catch {
      setError('Network error — please try again')
    } finally {
      setIssuing(false)
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(credential)
      setCopied(true)
    } catch {
      setError('Could not copy — select the credential and copy it by hand')
    }
  }

  async function handleRevoke(key: KeyRow) {
    if (!confirm(`Revoke ${key.name}? Anything using it stops working. This cannot be undone.`))
      return
    setError(null)
    setRevoking(key.id)
    try {
      const res = await fetch(`${apiPath}/${encodeURIComponent(key.id)}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json()
        setError(data.error ?? 'Failed to revoke key')
        return
      }
      setKeys((prev) => prev.filter((k) => k.id !== key.id))
    } catch {
      setError('Network error — please try again')
    } finally {
      setRevoking(null)
    }
  }

  return (
    <section aria-labelledby={titleId} className="space-y-3">
      <div>
        <h2 id={titleId} className="text-lg font-semibold text-gray-800">
          {title}
        </h2>
        {description && <p className="mt-1 text-sm text-gray-500">{description}</p>}
      </div>
      {error && (
        <p
          role="alert"
          className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-sm px-3 py-2"
        >
          {error}
        </p>
      )}
      {issued && (
        <section
          aria-labelledby={secretHeadingId}
          className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-3"
        >
          <h3 id={secretHeadingId} className="sr-only">
            New key secret
          </h3>
          <p className="text-sm font-medium text-amber-800">
            Copy this secret now. It won&apos;t be shown again.
          </p>
          {mcpEndpoint ? (
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-gray-500">Credential (send as Bearer token)</dt>
                <dd className="flex items-start gap-3">
                  <span className="select-all font-mono font-bold text-amber-900 break-all">
                    {credential}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopy}
                    aria-label="Copy credential"
                    className="shrink-0 text-sm text-amber-700 hover:text-amber-900 underline"
                  >
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </dd>
              </div>
              <div>
                <dt className="text-gray-500">MCP endpoint</dt>
                <dd className="select-all font-mono break-all">{mcpEndpoint}</dd>
              </div>
            </dl>
          ) : (
            <dl className="space-y-2 text-sm font-mono">
              <div>
                <dt className="inline text-gray-500">Key: </dt>
                <dd className="inline select-all">{issued.key}</dd>
              </div>
              <div>
                <dt className="inline text-gray-500">Secret: </dt>
                <dd className="inline select-all font-bold text-amber-900 break-all">
                  {issued.secret}
                </dd>
              </div>
            </dl>
          )}
          <button
            type="button"
            onClick={() => setIssued(null)}
            className="text-sm text-amber-700 hover:text-amber-900 underline"
          >
            I&apos;ve saved the secret
          </button>
        </section>
      )}
      {!showForm ? (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="inline-flex items-center px-4 py-2 border border-transparent rounded-md shadow-xs text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700"
        >
          {verbs.open}
        </button>
      ) : (
        <form
          onSubmit={handleIssue}
          className="bg-white border border-gray-200 rounded-lg p-4 space-y-4 max-w-sm"
        >
          <div>
            <label htmlFor={nameInputId} className="block text-sm font-medium text-gray-700">
              {nameLabel}
            </label>
            <input
              id={nameInputId}
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. production"
              className="mt-1 block w-full rounded-md border-gray-300 shadow-xs focus:border-indigo-500 focus:ring-indigo-500 sm:text-sm"
            />
          </div>
          {scopeOptions && (
            <fieldset aria-describedby={scopesHintId}>
              <legend className="block text-sm font-medium text-gray-700">Scopes</legend>
              <p id={scopesHintId} className="text-xs text-gray-500">
                Choose at least one.
              </p>
              <div className="mt-2 space-y-1">
                {scopeOptions.map((scope) => (
                  <label key={scope} className="flex items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={scopes.includes(scope)}
                      onChange={() => toggleScope(scopeOptions, scope)}
                      className="rounded-sm border-gray-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="font-mono">{scope}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex space-x-3">
            <button
              type="submit"
              disabled={issuing || cannotIssue}
              className="px-4 py-2 border border-transparent rounded-md shadow-xs text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
            >
              {issuing ? verbs.busy : verbs.submit}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowForm(false)
                setError(null)
              }}
              className="text-sm text-gray-600 hover:text-gray-900"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {keys.length === 0 ? (
        <p className="text-sm text-gray-500">No {title} yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <table aria-label={title} className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Name</th>
                <th className={TH}>Key</th>
                {scopeOptions && <th className={TH}>Scopes</th>}
                {showStore && <th className={TH}>Store</th>}
                <th className={TH}>Created</th>
                <th className={TH}>Last used</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {keys.map((k) => (
                <tr key={k.id}>
                  <td className="px-4 py-3 text-sm text-gray-800">{k.name}</td>
                  <td className="px-4 py-3 text-sm font-mono text-gray-600">{k.key}</td>
                  {scopeOptions && (
                    <td className="px-4 py-3 text-sm font-mono text-gray-600">
                      {k.scopes?.join(', ')}
                    </td>
                  )}
                  {showStore && (
                    <td className="px-4 py-3 text-sm text-gray-600">
                      {/* `||`, not `??`: an empty name falls back to the id too. */}
                      {k.store_name || <span className="font-mono">{k.store_id}</span>}
                    </td>
                  )}
                  <td className="px-4 py-3 text-sm text-gray-500">{formatDate(k.created_at)}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">
                    {k.last_used_at ? formatDate(k.last_used_at) : 'Never'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleRevoke(k)}
                      disabled={revoking === k.id}
                      aria-label={`Revoke ${k.name}`}
                      className="text-sm text-red-600 hover:text-red-800 disabled:opacity-50"
                    >
                      {revoking === k.id ? 'Revoking…' : 'Revoke'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
