import { describe, it, expect, vi, beforeEach } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PublicationWork } from '@ledewire/node'
import WorksBrowser from './WorksBrowser'

type WorkFixture = { url: string; last_mod: string | null } & Partial<PublicationWork>

function page(works: WorkFixture[], extra = {}) {
  return {
    publication_id: 'pub-1',
    domain: 'a.example',
    date_filter: 'applied',
    works: works.map((w) => ({
      page_kind: 'article',
      page_kind_basis: 'rule',
      topics: [],
      topics_basis: 'inherited',
      ...w,
    })),
    next_cursor: null,
    ...extra,
  }
}

function mockFetchOnce(status: number, body: object) {
  vi.mocked(global.fetch).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response)
}

/** Renders the browser without waiting for the first page it loads on open. */
function mount({
  bulkLicensable = true,
  wrapper,
}: { bulkLicensable?: boolean; wrapper?: typeof StrictMode } = {}) {
  return render(
    <WorksBrowser
      publicationId="pub-1"
      publicationName="Pub One"
      bulkLicensable={bulkLicensable}
    />,
    { wrapper },
  )
}

/** Renders the browser and waits for the first page it loads on open, which answers `first`. */
async function renderBrowser({ first = page([]), bulkLicensable = true } = {}) {
  mockFetchOnce(200, first)
  mount({ bulkLicensable })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Find articles' })).toBeEnabled())
}

/** The URLs the browser requested, in order. */
const requested = () => vi.mocked(global.fetch).mock.calls.map(([url]) => url)

const stored = () => JSON.parse(sessionStorage.getItem('lw_export_selection') ?? '[]')

describe('WorksBrowser', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
    global.fetch = vi.fn()
  })

  it('lists the first page of works on open, with no filters', async () => {
    await renderBrowser({ first: page([{ url: 'https://a.example/1', last_mod: null }]) })
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
    expect(requested()).toEqual(['/api/publications/pub-1/works'])
  })

  it('keeps only the latest first-page load when the browser mounts twice', async () => {
    // Strict Mode mounts, unmounts and remounts. The first load's answer, arriving last,
    // must not replace the second's.
    let resolveStale!: (r: Response) => void
    vi.mocked(global.fetch).mockReturnValueOnce(new Promise((r) => (resolveStale = r)))
    mockFetchOnce(200, page([{ url: 'https://a.example/fresh', last_mod: null }]))
    mount({ wrapper: StrictMode })
    expect(await screen.findByText('https://a.example/fresh')).toBeInTheDocument()

    resolveStale({
      ok: true,
      status: 200,
      json: async () => page([{ url: 'https://a.example/stale', last_mod: null }]),
    } as Response)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText('https://a.example/stale')).not.toBeInTheDocument()
    expect(screen.getByText('https://a.example/fresh')).toBeInTheDocument()
  })

  it('shows it is loading, with the filters locked, until the first page arrives', async () => {
    let resolve!: (r: Response) => void
    vi.mocked(global.fetch).mockReturnValueOnce(new Promise((r) => (resolve = r)))
    mount()

    expect(screen.getByRole('status')).toHaveTextContent('Loading articles…')
    expect(screen.getByRole('button', { name: 'Find articles' })).toBeDisabled()
    expect(screen.getByLabelText('Page kind')).toBeDisabled()

    resolve({
      ok: true,
      status: 200,
      json: async () => page([{ url: 'https://a.example/1', last_mod: null }]),
    } as Response)
    await screen.findByText('https://a.example/1')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Find articles' })).toBeEnabled()
    expect(screen.getByLabelText('Page kind')).toBeEnabled()
  })

  it('says why the first page failed, and searching still works after', async () => {
    mockFetchOnce(429, { error: 'slow down' })
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)

    mockFetchOnce(200, page([{ url: 'https://a.example/1', last_mod: null }]))
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    expect(await screen.findByText('https://a.example/1')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('loads more after the first page with its cursor and no filters', async () => {
    await renderBrowser({
      first: page([{ url: 'https://a.example/1', last_mod: null }], { next_cursor: 'c2' }),
    })
    mockFetchOnce(200, page([{ url: 'https://a.example/2', last_mod: null }]))
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('https://a.example/2')).toBeInTheDocument()
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
    expect(requested().at(-1)).toBe('/api/publications/pub-1/works?cursor=c2')
  })

  it('searches with the date range and lists works', async () => {
    await renderBrowser()
    mockFetchOnce(200, page([{ url: 'https://a.example/1', last_mod: '2026-01-05T00:00:00Z' }]))
    await userEvent.type(screen.getByLabelText('From'), '2026-01-01')
    await userEvent.type(screen.getByLabelText('To'), '2026-01-31')
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    expect(await screen.findByText('https://a.example/1')).toBeInTheDocument()
    expect(requested()).toContain('/api/publications/pub-1/works?from=2026-01-01&to=2026-01-31')
  })

  it("shows each work's page kind and topics as readable labels", async () => {
    await renderBrowser({
      first: page([
        {
          url: 'https://a.example/1',
          last_mod: null,
          page_kind: 'section_index',
          topics: ['sports', 'books-and-literature'],
        },
      ]),
    })
    const row = screen.getByText('https://a.example/1').closest('tr')!
    expect(within(row).getByText('Section index')).toBeInTheDocument()
    expect(within(row).getByText('Sports')).toBeInTheDocument()
    expect(within(row).getByText('Books and literature')).toBeInTheDocument()
  })

  it('reloads with the chosen page kind as soon as it changes', async () => {
    await renderBrowser()
    mockFetchOnce(200, page([{ url: 'https://a.example/1', last_mod: null }]))
    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Article')
    await screen.findByText('https://a.example/1')
    expect(requested().at(-1)).toBe('/api/publications/pub-1/works?page_kind=article')
  })

  it('changing the page kind after a search reloads from the first page', async () => {
    await renderBrowser()
    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/1', last_mod: null }], { next_cursor: 'c2' }),
    )
    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/2', last_mod: null }], { next_cursor: 'c3' }),
    )
    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/9', last_mod: null }], { next_cursor: 'c9' }),
    )
    mockFetchOnce(200, page([{ url: 'https://a.example/10', last_mod: null }]))
    await userEvent.type(screen.getByLabelText('From'), '2026-01-01')
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    await screen.findByText('https://a.example/1')
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('https://a.example/2')

    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Article')

    expect(await screen.findByText('https://a.example/9')).toBeInTheDocument()
    expect(requested().at(-1)).toBe(
      '/api/publications/pub-1/works?from=2026-01-01&page_kind=article',
    )
    expect(screen.queryByText('https://a.example/1')).not.toBeInTheDocument()
    expect(screen.queryByText('https://a.example/2')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('https://a.example/10')).toBeInTheDocument()
    expect(requested().at(-1)).toBe(
      '/api/publications/pub-1/works?from=2026-01-01&page_kind=article&cursor=c9',
    )
  })

  it('locks the page kind while a load is in flight', async () => {
    await renderBrowser({ first: page([{ url: 'https://a.example/1', last_mod: null }]) })
    let resolve!: (r: Response) => void
    vi.mocked(global.fetch).mockReturnValueOnce(new Promise((r) => (resolve = r)))

    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Article')
    expect(screen.getByLabelText('Page kind')).toBeDisabled()

    resolve({
      ok: true,
      status: 200,
      json: async () => page([{ url: 'https://a.example/9', last_mod: null }]),
    } as Response)
    await screen.findByText('https://a.example/9')
    expect(screen.getByLabelText('Page kind')).toBeEnabled()
  })

  it('puts the page kind back when changing it fails', async () => {
    await renderBrowser({ first: page([{ url: 'https://a.example/1', last_mod: null }]) })
    mockFetchOnce(429, { error: 'slow down' })

    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Article')

    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)
    expect(screen.getByLabelText('Page kind')).toHaveValue('')
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
  })

  it('says an empty page with more pages behind it is not the end', async () => {
    await renderBrowser()
    mockFetchOnce(200, page([], { next_cursor: 'c2' }))
    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Media')
    expect(
      await screen.findByText('No matching articles on this page — load more to keep looking.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('No articles found.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument()
  })

  it('selects a single work and all shown works', async () => {
    await renderBrowser({
      first: page([
        { url: 'https://a.example/1', last_mod: null },
        { url: 'https://a.example/2', last_mod: null },
      ]),
    })
    await userEvent.click(screen.getByLabelText('Select https://a.example/1'))
    expect(stored()).toEqual([
      { url: 'https://a.example/1', publicationId: 'pub-1', publicationName: 'Pub One' },
    ])
    expect(screen.getByRole('link', { name: 'Review export (1)' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Select all shown' }))
    expect(stored()).toHaveLength(2)

    await userEvent.click(screen.getByLabelText('Select https://a.example/1'))
    expect(stored().map((w: { url: string }) => w.url)).toEqual(['https://a.example/2'])
  })

  it('filters shown works by URL', async () => {
    await renderBrowser({
      first: page([
        { url: 'https://a.example/sports/1', last_mod: null },
        { url: 'https://a.example/news/2', last_mod: null },
      ]),
    })
    await userEvent.type(screen.getByLabelText('Filter by URL'), 'sports')
    expect(screen.queryByText('https://a.example/news/2')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Select all shown' }))
    expect(stored().map((w: { url: string }) => w.url)).toEqual(['https://a.example/sports/1'])
  })

  it('loads more with the cursor and the original range', async () => {
    await renderBrowser()
    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/1', last_mod: null }], { next_cursor: 'c2' }),
    )
    mockFetchOnce(200, page([{ url: 'https://a.example/2', last_mod: null }]))
    await userEvent.type(screen.getByLabelText('From'), '2026-01-01')
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    await screen.findByText('https://a.example/1')
    await userEvent.clear(screen.getByLabelText('From'))
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('https://a.example/2')).toBeInTheDocument()
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
    expect(requested().at(-1)).toBe('/api/publications/pub-1/works?from=2026-01-01&cursor=c2')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('keeps the loaded works when loading more is rate limited, and can load more again', async () => {
    await renderBrowser({
      first: page([{ url: 'https://a.example/1', last_mod: null }], { next_cursor: 'c2' }),
    })
    mockFetchOnce(429, { error: 'slow down' })
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()

    mockFetchOnce(200, page([{ url: 'https://a.example/2', last_mod: null }]))
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('https://a.example/2')).toBeInTheDocument()
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(requested().slice(-2)).toEqual([
      '/api/publications/pub-1/works?cursor=c2',
      '/api/publications/pub-1/works?cursor=c2',
    ])
  })

  it('notes when the date range is unsupported', async () => {
    await renderBrowser()
    mockFetchOnce(200, page([], { date_filter: 'unsupported' }))
    await userEvent.type(screen.getByLabelText('From'), '2026-01-01')
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    expect(await screen.findByText(/date range was ignored/i)).toBeInTheDocument()
    expect(screen.getByText('No articles found.')).toBeInTheDocument()
  })

  it('disables selection for publications that are not bulk licensable', async () => {
    await renderBrowser({
      first: page([{ url: 'https://a.example/1', last_mod: null }]),
      bulkLicensable: false,
    })
    expect(screen.getByText(/isn.t available for bulk licensing/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Select https://a.example/1')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Select all shown' })).not.toBeInTheDocument()
  })

  it('explains rate limiting', async () => {
    await renderBrowser()
    mockFetchOnce(429, { error: 'slow down' })
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)
  })

  it('shows API errors', async () => {
    await renderBrowser()
    mockFetchOnce(400, { error: 'from must be YYYY-MM-DD' })
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('from must be YYYY-MM-DD')
  })

  it('shows a network error', async () => {
    await renderBrowser()
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('offline'))
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/network error/i))
  })
})
