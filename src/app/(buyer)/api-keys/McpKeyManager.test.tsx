import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { McpKeyRow } from '@/lib/mcp-keys'
import McpKeyManager from './McpKeyManager'

const ENDPOINT = 'https://api.ledewire.com/v1/mcp'

function makeKey(overrides: Partial<McpKeyRow> = {}): McpKeyRow {
  return {
    id: 'k-1',
    label: 'Claude Desktop',
    key: 'mcp_abc',
    scopes: ['mcp:search'],
    store_id: null,
    store_name: null,
    created_at: '2026-03-01T12:00:00Z',
    last_used_at: null,
    ...overrides,
  }
}

function renderManager(initialKeys: McpKeyRow[] = []) {
  return render(<McpKeyManager initialKeys={initialKeys} mcpEndpoint={ENDPOINT} />)
}

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, json: async () => body } as Response
}

async function openForm() {
  await userEvent.click(screen.getByRole('button', { name: 'Create MCP key' }))
}

describe('McpKeyManager', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('lists each key with its label, key id, scopes, created and last-used dates', () => {
    renderManager([
      makeKey(),
      makeKey({
        id: 'k-2',
        label: 'shopper',
        key: 'mcp_def',
        scopes: ['mcp:search', 'mcp:purchase'],
        last_used_at: '2026-04-02T12:00:00Z',
      }),
    ])
    const table = screen.getByRole('table', { name: 'MCP keys' })
    const [, claude, shopper] = within(table).getAllByRole('row')
    expect(within(claude).getByText('Claude Desktop')).toBeInTheDocument()
    expect(within(claude).getByText('mcp_abc')).toBeInTheDocument()
    expect(within(claude).getByText('mcp:search')).toBeInTheDocument()
    expect(
      within(claude).getByText(new Date('2026-03-01T12:00:00Z').toLocaleDateString()),
    ).toBeInTheDocument()
    expect(within(claude).getByText('Never')).toBeInTheDocument()
    expect(within(shopper).getByText('mcp:search, mcp:purchase')).toBeInTheDocument()
    expect(
      within(shopper).getByText(new Date('2026-04-02T12:00:00Z').toLocaleDateString()),
    ).toBeInTheDocument()
  })

  it('names the Store a store-scoped key is bound to, in the body font', () => {
    renderManager([
      makeKey(),
      makeKey({ id: 'k-2', label: 'seller', store_id: 'store-123', store_name: 'Daily Planet' }),
    ])
    const table = screen.getByRole('table', { name: 'MCP keys' })
    const [, claude, seller] = within(table).getAllByRole('row')
    const name = within(seller).getByText('Daily Planet')
    expect(name).not.toHaveClass('font-mono')
    expect(within(seller).queryByText('store-123')).not.toBeInTheDocument()
    expect(within(claude).queryByText('Daily Planet')).not.toBeInTheDocument()
  })

  it('leaves out the Store column when no key is bound to a Store', () => {
    renderManager([makeKey()])
    const table = screen.getByRole('table', { name: 'MCP keys' })
    expect(within(table).queryByRole('columnheader', { name: 'Store' })).not.toBeInTheDocument()
  })

  it('shows the store id of a store-scoped key, and nothing for one without, when the Store has no name', () => {
    renderManager([
      makeKey(),
      makeKey({
        id: 'k-2',
        label: 'seller',
        scopes: ['mcp:search', 'mcp:manage_content'],
        store_id: 'store-123',
      }),
    ])
    const table = screen.getByRole('table', { name: 'MCP keys' })
    const [header, claude, seller] = within(table).getAllByRole('row')
    expect(within(header).getByText('Store')).toBeInTheDocument()
    expect(within(seller).getByText('store-123')).toBeInTheDocument()
    expect(within(seller).getByText('mcp:search, mcp:manage_content')).toBeInTheDocument()
    expect(within(claude).queryByText('store-123')).not.toBeInTheDocument()
  })

  it('says when there are no keys', () => {
    renderManager()
    expect(screen.getByText('No MCP keys yet.')).toBeInTheDocument()
  })

  it('starts with mcp:search checked, mcp:purchase unchecked, and no store scopes', async () => {
    renderManager()
    await openForm()
    const scopes = screen.getByRole('group', { name: 'Scopes' })
    expect(within(scopes).getAllByRole('checkbox')).toHaveLength(2)
    expect(within(scopes).getByRole('checkbox', { name: 'mcp:search' })).toBeChecked()
    expect(within(scopes).getByRole('checkbox', { name: 'mcp:purchase' })).not.toBeChecked()
  })

  it('will not create a key with no scope selected', async () => {
    global.fetch = vi.fn()
    renderManager()
    await openForm()
    await userEvent.type(screen.getByLabelText('Label'), 'ci')
    await userEvent.click(screen.getByRole('checkbox', { name: 'mcp:search' }))
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Label'), '{enter}')
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['an empty label', ''],
    ['a label of only spaces', '   '],
  ])('will not create a key with %s', async (_case, label) => {
    global.fetch = vi.fn()
    renderManager()
    await openForm()
    if (label) await userEvent.type(screen.getByLabelText('Label'), label)
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Label'), '{enter}')
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('shows the key:secret and endpoint once, then lists the key without a page reload', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse(201, {
        ...makeKey({
          id: 'k-9',
          label: 'ci',
          key: 'mcp_new',
          scopes: ['mcp:search', 'mcp:purchase'],
        }),
        secret: 'f00dcafe',
      }),
    )
    global.fetch = fetchMock
    renderManager()

    await openForm()
    await userEvent.type(screen.getByLabelText('Label'), 'ci')
    await userEvent.click(screen.getByRole('checkbox', { name: 'mcp:purchase' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/mcp-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'ci', scopes: ['mcp:search', 'mcp:purchase'] }),
    })
    const panel = await screen.findByRole('region', { name: 'New key secret' })
    // An MCP client presents key and secret together as one Bearer credential.
    expect(within(panel).getByText('mcp_new:f00dcafe')).toBeInTheDocument()
    expect(within(panel).getByText(ENDPOINT)).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'Copy credential' }))
    expect(writeText).toHaveBeenCalledWith('mcp_new:f00dcafe')

    await userEvent.click(within(panel).getByRole('button', { name: "I've saved the secret" }))
    expect(screen.queryByText(/f00dcafe/)).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const table = screen.getByRole('table', { name: 'MCP keys' })
    expect(within(table).getByText('ci')).toBeInTheDocument()
  })

  it('shows a create error in an alert and shows no secret', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(422, { error: 'Label taken' }))
    renderManager()
    await openForm()
    await userEvent.type(screen.getByLabelText('Label'), 'ci')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Label taken'))
    expect(screen.queryByRole('region', { name: 'New key secret' })).not.toBeInTheDocument()
  })

  it('revokes a key after confirmation and removes it from the list', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(200, { ok: true }))
    global.fetch = fetchMock
    renderManager([makeKey(), makeKey({ id: 'k-2', label: 'shopper' })])

    await userEvent.click(screen.getByRole('button', { name: 'Revoke shopper' }))

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('shopper'))
    expect(fetchMock).toHaveBeenCalledWith('/api/mcp-keys/k-2', { method: 'DELETE' })
    await waitFor(() => expect(screen.queryByText('shopper')).not.toBeInTheDocument())
    expect(screen.getByText('Claude Desktop')).toBeInTheDocument()
  })
})
