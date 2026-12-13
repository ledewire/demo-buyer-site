import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PublicationWork } from '@ledewire/node'
import WorksBrowser from './WorksBrowser'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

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

function mockFetchOnce(status: number, body: object, headers: Record<string, string> = {}) {
  vi.mocked(global.fetch).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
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

/** What the browser opens on, for the pinned today of 13 December 2026. */
const OPENING = '/api/publications/pub-1/works?from=2026-09-13&to=2026-12-13&page_kind=article'

/** Replaces the date range in the inputs; a blank date is left empty. */
async function setDates(from: string, to: string) {
  for (const [label, value] of [
    ['From', from],
    ['To', to],
  ]) {
    await userEvent.clear(screen.getByLabelText(label))
    if (value) await userEvent.type(screen.getByLabelText(label), value)
  }
}

/** The URLs the browser requested, in order. */
const requested = () => vi.mocked(global.fetch).mock.calls.map(([url]) => url)

const stored = () => JSON.parse(sessionStorage.getItem('lw_export_selection') ?? '[]')

describe('WorksBrowser', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
    global.fetch = vi.fn()
    push.mockReset()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 13, 12) })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('opening filters', () => {
    it('opens on the last three months of Articles, and shows them in the inputs', async () => {
      await renderBrowser({ first: page([{ url: 'https://a.example/1', last_mod: null }]) })
      expect(requested()).toEqual([OPENING])
      expect(screen.getByLabelText('From')).toHaveValue('2026-09-13')
      expect(screen.getByLabelText('To')).toHaveValue('2026-12-13')
      expect(screen.getByLabelText('Page kind')).toHaveValue('article')
    })

    it('sends no filters once the Buyer clears the dates and chooses All kinds', async () => {
      await renderBrowser({ first: page([{ url: 'https://a.example/1', last_mod: null }]) })
      await userEvent.clear(screen.getByLabelText('From'))
      await userEvent.clear(screen.getByLabelText('To'))
      mockFetchOnce(200, page([{ url: 'https://a.example/2', last_mod: null }]))
      await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'All kinds')
      await screen.findByText('https://a.example/2')
      mockFetchOnce(200, page([{ url: 'https://a.example/3', last_mod: null }]))
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      await screen.findByText('https://a.example/3')
      expect(requested().at(-1)).toBe('/api/publications/pub-1/works')
    })

    it('reloads once without dates when the publication has none, and says so', async () => {
      mockFetchOnce(200, page([], { date_filter: 'unsupported' }))
      await renderBrowser({
        first: page([{ url: 'https://a.example/1', last_mod: null }], {
          date_filter: 'not_requested',
          next_cursor: 'c2',
        }),
      })
      expect(requested()).toEqual([OPENING, '/api/publications/pub-1/works?page_kind=article'])
      expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
      expect(screen.getByLabelText('From')).toHaveValue('')
      expect(screen.getByLabelText('To')).toHaveValue('')
      expect(screen.getByLabelText('Page kind')).toHaveValue('article')
      expect(screen.getByText(/articles can't be filtered by date/i)).toBeInTheDocument()

      mockFetchOnce(200, page([{ url: 'https://a.example/2', last_mod: null }]))
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
      await screen.findByText('https://a.example/2')
      expect(requested().at(-1)).toBe('/api/publications/pub-1/works?page_kind=article&cursor=c2')
      expect(screen.getByText(/articles can't be filtered by date/i)).toBeInTheDocument()
    })

    it('never drops a date range the Buyer chose', async () => {
      await renderBrowser({ first: page([{ url: 'https://a.example/1', last_mod: null }]) })
      mockFetchOnce(200, page([], { date_filter: 'unsupported' }))
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      expect(
        await screen.findByText(/articles without modification dates can't be included/i),
      ).toBeInTheDocument()
      expect(screen.queryByText(/ignored/i)).not.toBeInTheDocument()
      expect(screen.queryByText(/can't be filtered by date/i)).not.toBeInTheDocument()
      expect(requested()).toEqual([OPENING, OPENING])
      expect(screen.getByLabelText('From')).toHaveValue('2026-09-13')
    })
  })

  describe('Show all articles', () => {
    it('is offered when nothing matches the filters, and clears both of them', async () => {
      await renderBrowser()
      expect(screen.getByText('No articles found.')).toBeInTheDocument()

      mockFetchOnce(200, page([{ url: 'https://a.example/1', last_mod: null }]))
      await userEvent.click(screen.getByRole('button', { name: 'Show all articles' }))
      await screen.findByText('https://a.example/1')
      expect(requested().at(-1)).toBe('/api/publications/pub-1/works')
      expect(screen.getByLabelText('From')).toHaveValue('')
      expect(screen.getByLabelText('To')).toHaveValue('')
      expect(screen.getByLabelText('Page kind')).toHaveValue('')
    })

    it('is offered on an empty page with more pages behind it', async () => {
      await renderBrowser({ first: page([], { next_cursor: 'c2' }) })
      expect(
        screen.getByText('No matching articles on this page — load more to keep looking.'),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Show all articles' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument()
    })

    it('is not offered when no filter is set', async () => {
      await renderBrowser()
      mockFetchOnce(200, page([]))
      await userEvent.click(screen.getByRole('button', { name: 'Show all articles' }))
      await waitFor(() => expect(requested()).toHaveLength(2))
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Show all articles' })).not.toBeInTheDocument(),
      )
      expect(screen.getByText('No articles found.')).toBeInTheDocument()
    })

    it('puts the filters back when showing all fails', async () => {
      await renderBrowser()
      mockFetchOnce(429, { error: 'slow down' })
      await userEvent.click(screen.getByRole('button', { name: 'Show all articles' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)
      expect(screen.getByLabelText('From')).toHaveValue('2026-09-13')
      expect(screen.getByLabelText('Page kind')).toHaveValue('article')
    })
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
    expect(screen.getByLabelText('From')).toBeDisabled()
    expect(screen.getByLabelText('To')).toBeDisabled()

    resolve({
      ok: true,
      status: 200,
      json: async () => page([{ url: 'https://a.example/1', last_mod: null }]),
    } as Response)
    await screen.findByText('https://a.example/1')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Find articles' })).toBeEnabled()
    expect(screen.getByLabelText('Page kind')).toBeEnabled()
    expect(screen.getByLabelText('From')).toBeEnabled()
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

  it('loads more after the first page with its cursor and the opening filters', async () => {
    await renderBrowser({
      first: page([{ url: 'https://a.example/1', last_mod: null }], { next_cursor: 'c2' }),
    })
    mockFetchOnce(200, page([{ url: 'https://a.example/2', last_mod: null }]))
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('https://a.example/2')).toBeInTheDocument()
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
    expect(requested().at(-1)).toBe(`${OPENING}&cursor=c2`)
  })

  it('searches with the date range and lists works', async () => {
    await renderBrowser()
    mockFetchOnce(200, page([{ url: 'https://a.example/1', last_mod: '2026-01-05T00:00:00Z' }]))
    await setDates('2026-01-01', '2026-01-31')
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    expect(await screen.findByText('https://a.example/1')).toBeInTheDocument()
    expect(requested().at(-1)).toBe(
      '/api/publications/pub-1/works?from=2026-01-01&to=2026-01-31&page_kind=article',
    )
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
    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Media')
    await screen.findByText('https://a.example/1')
    expect(requested().at(-1)).toBe(
      '/api/publications/pub-1/works?from=2026-09-13&to=2026-12-13&page_kind=media',
    )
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
    await setDates('2026-01-01', '')
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    await screen.findByText('https://a.example/1')
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('https://a.example/2')

    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Media')

    expect(await screen.findByText('https://a.example/9')).toBeInTheDocument()
    expect(requested().at(-1)).toBe('/api/publications/pub-1/works?from=2026-01-01&page_kind=media')
    expect(screen.queryByText('https://a.example/1')).not.toBeInTheDocument()
    expect(screen.queryByText('https://a.example/2')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('https://a.example/10')).toBeInTheDocument()
    expect(requested().at(-1)).toBe(
      '/api/publications/pub-1/works?from=2026-01-01&page_kind=media&cursor=c9',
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

    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Media')

    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)
    expect(screen.getByLabelText('Page kind')).toHaveValue('article')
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
    await setDates('2026-01-01', '')
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    await screen.findByText('https://a.example/1')
    await userEvent.clear(screen.getByLabelText('From'))
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('https://a.example/2')).toBeInTheDocument()
    expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
    expect(requested().at(-1)).toBe(
      '/api/publications/pub-1/works?from=2026-01-01&page_kind=article&cursor=c2',
    )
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
    expect(requested().slice(-2)).toEqual([`${OPENING}&cursor=c2`, `${OPENING}&cursor=c2`])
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

  describe('requesting a quote for all results', () => {
    const work = (path: string) => ({ url: `https://a.example/${path}`, last_mod: null })
    const quoteAll = () => userEvent.click(screen.getByRole('button', { name: 'Request quote' }))

    /** The URLs each `POST /api/exports` asked for. */
    const exported = () =>
      vi
        .mocked(global.fetch)
        .mock.calls.filter(([url]) => url === '/api/exports')
        .map(([, init]) => JSON.parse(init?.body as string).urls)

    /** Answers the purchase-history check, then the quote request. */
    function mockQuote(alreadyBought = 0) {
      mockFetchOnce(200, { count: alreadyBought })
      mockFetchOnce(201, { id: 'acq-1' })
    }

    it('gathers every page, requests one quote and opens its export', async () => {
      const confirm = vi.spyOn(window, 'confirm')
      await renderBrowser({ first: page([work('1')], { next_cursor: 'c2' }) })
      mockFetchOnce(200, page([], { next_cursor: 'c3' }))
      mockFetchOnce(200, page([work('1'), work('2')]))
      mockQuote()
      await quoteAll()

      await waitFor(() => expect(push).toHaveBeenCalledWith('/exports/acq-1'))
      expect(requested().slice(1)).toEqual([
        `${OPENING}&cursor=c2`,
        `${OPENING}&cursor=c3`,
        '/api/purchases/matches',
        '/api/exports',
      ])
      expect(exported()).toEqual([['https://a.example/1', 'https://a.example/2']])
      expect(confirm).not.toHaveBeenCalled()
      expect(stored()).toEqual([])
      // Gathered works stay out of the table.
      expect(screen.queryByText('https://a.example/2')).not.toBeInTheDocument()
    })

    /** Answers the next request only when the returned function is called. */
    function mockFetchLater(body: object) {
      let resolve!: (r: Response) => void
      vi.mocked(global.fetch).mockReturnValueOnce(new Promise((r) => (resolve = r)))
      return () => resolve({ ok: true, status: 200, json: async () => body } as Response)
    }

    /** Gives anything still running the time to send its next requests. */
    const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))

    const stop = () => userEvent.click(screen.getByRole('button', { name: 'Stop' }))

    const FIRST = { first: page([work('1')], { next_cursor: 'c2' }) }

    /** Spies on the confirmation; every warning in it, as one string. */
    function mockConfirm(answer: boolean) {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(answer)
      return { confirm, asked: () => confirm.mock.calls.map(([message]) => message) }
    }

    it('is offered only where articles can be licensed in bulk and there may be some', async () => {
      await renderBrowser({ ...FIRST, bulkLicensable: false })
      expect(screen.queryByRole('button', { name: 'Request quote' })).toBeNull()
    })

    it('is offered on an empty page with more behind it, but not on an empty result', async () => {
      await renderBrowser({ first: page([], { next_cursor: 'c2' }) })
      expect(screen.getByRole('button', { name: 'Request quote' })).toBeEnabled()
      mockFetchOnce(200, page([]))
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      await screen.findByText('No articles found.')
      expect(screen.queryByRole('button', { name: 'Request quote' })).toBeNull()
    })

    it('uses the filters the rows came from, not unsearched edits to them', async () => {
      await renderBrowser()
      await setDates('2026-01-01', '')
      mockFetchOnce(200, FIRST.first)
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      await screen.findByText('https://a.example/1')
      await userEvent.clear(screen.getByLabelText('From'))
      mockFetchOnce(200, page([work('2')]))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(requested()).toContain(
        '/api/publications/pub-1/works?from=2026-01-01&page_kind=article&cursor=c2',
      )
    })

    it('sends only URLs matching "Filter by URL", from every page', async () => {
      await renderBrowser({
        first: page([work('sports/1'), work('news/1')], { next_cursor: 'c2' }),
      })
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'SPORTS')
      mockFetchOnce(200, page([work('news/2'), work('sports/2')]))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(exported()).toEqual([['https://a.example/sports/1', 'https://a.example/sports/2']])
    })

    it('says so and asks for no quote when nothing matches', async () => {
      await renderBrowser(FIRST)
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'zzz')
      mockFetchOnce(200, page([work('2')]))
      await quoteAll()
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'No articles match, so there is nothing to quote.',
      )
      expect(exported()).toEqual([])
    })

    it('leaves the export Selection as it was', async () => {
      await renderBrowser({ first: page([work('1'), work('2')]) })
      await userEvent.click(screen.getByLabelText('Select https://a.example/2'))
      const before = stored()
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(stored()).toEqual(before)
    })

    it('counts what it has found and locks the filters while gathering', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(200, page([work('2')], { next_cursor: 'c3' }))
      const answer = mockFetchLater(page([]))
      await quoteAll()

      expect(await screen.findByText(/2 articles found so far/)).toBeInTheDocument()
      for (const label of ['From', 'To', 'Page kind', 'Filter by URL']) {
        expect(screen.getByLabelText(label)).toBeDisabled()
      }
      for (const name of ['Find articles', 'Load more', 'Request quote']) {
        expect(screen.getByRole('button', { name })).toBeDisabled()
      }

      mockQuote()
      answer()
      await waitFor(() => expect(push).toHaveBeenCalled())
    })

    it('stops without a quote, and continues from the last page that loaded', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(200, page([work('news/2')], { next_cursor: 'c3' }))
      const answer = mockFetchLater(page([work('late')]))
      await quoteAll()
      await screen.findByText(/2 articles found so far/)
      await stop()
      mockQuote()
      answer()
      await settle()
      expect(screen.queryByText(/found so far/)).not.toBeInTheDocument()
      const { signal } = vi.mocked(global.fetch).mock.lastCall![1]!
      expect(signal!.aborted).toBe(true)
      expect(exported()).toEqual([])
      vi.mocked(global.fetch).mockReset()

      // The new text applies to everything gathered so far.
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'news')
      mockFetchOnce(200, page([work('news/3')]))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(requested()).toEqual([
        `${OPENING}&cursor=c3`,
        '/api/purchases/matches',
        '/api/exports',
      ])
      expect(exported()).toEqual([['https://a.example/news/2', 'https://a.example/news/3']])
    })

    it('starts over after a new search', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(200, page([work('old')], { next_cursor: 'c3' }))
      mockFetchLater(page([]))
      await quoteAll()
      await screen.findByText(/2 articles found so far/)
      await stop()

      mockFetchOnce(200, page([work('new')]))
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      await screen.findByText('https://a.example/new')
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(exported()).toEqual([['https://a.example/new']])
    })

    it('continues from pages loaded after it stopped', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(500, { error: 'boom' })
      await quoteAll()
      await screen.findByRole('alert')
      mockFetchOnce(200, page([work('2')], { next_cursor: 'c3' }))
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
      await screen.findByText('https://a.example/2')
      mockFetchOnce(200, page([work('3')]))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(requested().at(-3)).toBe(`${OPENING}&cursor=c3`)
      expect(exported()[0]).toHaveLength(3)
    })

    it('asks for no quote once the Buyer leaves the page', async () => {
      mockFetchOnce(200, FIRST.first)
      const { unmount } = mount()
      await screen.findByText('https://a.example/1')
      const answer = mockFetchLater(page([work('2')]))
      await quoteAll()
      unmount()
      expect(vi.mocked(global.fetch).mock.lastCall![1]!.signal!.aborted).toBe(true)
      mockQuote()
      answer()
      await settle()
      expect(exported()).toEqual([])
    })

    it('waits out a rate limit, then asks for the same page again', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(429, { error: 'slow down' }, { 'Retry-After': '1' })
      mockFetchOnce(200, page([work('2')]))
      mockQuote()
      await quoteAll()
      expect(await screen.findByText(/waiting 1 second/i)).toBeInTheDocument()
      await waitFor(() => expect(push).toHaveBeenCalled(), { timeout: 3000 })
      expect(requested().slice(1, 3)).toEqual([`${OPENING}&cursor=c2`, `${OPENING}&cursor=c2`])
    })

    it('waits a minute when the rate limit does not say, and can be stopped', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(429, { error: 'slow down' })
      await quoteAll()
      expect(await screen.findByText(/waiting 60 seconds/i)).toBeInTheDocument()
      mockFetchOnce(200, page([work('2')]))
      mockQuote()
      await stop()
      await settle()
      expect(screen.getByRole('button', { name: 'Request quote' })).toBeEnabled()
      expect(exported()).toEqual([])
    })

    it('shows why gathering failed, then continues from the last page that loaded', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(200, page([work('2')], { next_cursor: 'c3' }))
      mockFetchOnce(502, { error: 'Catalog unavailable' })
      await quoteAll()
      expect(await screen.findByRole('alert')).toHaveTextContent('Catalog unavailable')
      expect(exported()).toEqual([])

      mockFetchOnce(200, page([]))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(requested().at(-3)).toBe(`${OPENING}&cursor=c3`)
      expect(exported()).toEqual([['https://a.example/1', 'https://a.example/2']])
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('stays locked once the quote is in, while the export opens', async () => {
      await renderBrowser({ first: page([work('1')]) })
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      await settle()
      expect(screen.getByRole('button', { name: 'Request quote' })).toBeDisabled()
      expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument()
    })

    it('starts over after the page kind changes', async () => {
      await renderBrowser(FIRST)
      mockFetchOnce(502, { error: 'Catalog unavailable' })
      await quoteAll()
      await screen.findByRole('alert')
      mockFetchOnce(200, page([work('media')]))
      await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Media')
      await screen.findByText('https://a.example/media')
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(exported()).toEqual([['https://a.example/media']])
    })

    it('stays on the list with the reason when the quote is refused', async () => {
      await renderBrowser({ first: page([work('1')]) })
      mockFetchOnce(200, { count: 0 })
      mockFetchOnce(422, { error: 'Split this in two', type: 'selection_value_too_large' })
      await quoteAll()
      expect(await screen.findByRole('alert')).toHaveTextContent('Split this in two')
      expect(screen.getByText('https://a.example/1')).toBeInTheDocument()
      expect(push).not.toHaveBeenCalled()
    })

    it.each([
      [true, 1],
      [false, 0],
    ])('asks about articles already bought (answer %s)', async (answer, quotes) => {
      const { asked } = mockConfirm(answer)
      await renderBrowser({ first: page([work('1'), work('2')]) })
      mockQuote(1)
      await quoteAll()
      await waitFor(() => expect(asked()).toHaveLength(1))
      expect(asked()[0]).toMatch(
        /already bought 1 of these articles\. You will be charged again for it/,
      )
      await settle()
      expect(exported()).toHaveLength(quotes)
      if (answer) expect(exported()[0]).toHaveLength(2)
      else expect(screen.getByRole('button', { name: 'Request quote' })).toBeEnabled()
    })

    it.each([
      ['the check fails', 500, { error: 'boom' }],
      ['the check answers without a count', 200, {}],
    ])('asks before continuing when %s', async (_label, status, body) => {
      const { confirm, asked } = mockConfirm(false)
      await renderBrowser({ first: page([work('1')]) })
      mockFetchOnce(status, body)
      await quoteAll()
      await waitFor(() => expect(asked()[0]).toMatch(/couldn't check/))
      await settle()
      expect(exported()).toEqual([])

      confirm.mockReturnValue(true)
      mockFetchOnce(status, body)
      mockFetchOnce(201, { id: 'acq-1' })
      await quoteAll()
      await waitFor(() => expect(exported()).toEqual([['https://a.example/1']]))
    })

    it('mentions missing dates when nothing matches', async () => {
      await renderBrowser({
        first: page([], { date_filter: 'unsupported', next_cursor: 'c2' }),
      })
      mockFetchOnce(200, page([]))
      await quoteAll()
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(/No articles match/)
      expect(alert).toHaveTextContent(/without modification dates/)
    })

    it('asks for no quote when the Buyer declines the first 10,000', async () => {
      const { asked } = mockConfirm(false)
      await renderBrowser(FIRST)
      mockFetchOnce(200, page(Array.from({ length: 10_000 }, (_, i) => work(`many/${i}`))))
      mockFetchOnce(200, { count: 0 })
      await quoteAll()
      await waitFor(() => expect(asked()[0]).toMatch(/only the first 10,000/i))
      await settle()
      expect(exported()).toEqual([])
    })

    it('asks when a page loaded earlier could not be searched by date', async () => {
      const { confirm, asked } = mockConfirm(false)
      await renderBrowser({
        first: page([], { date_filter: 'unsupported', next_cursor: 'c2' }),
      })
      mockFetchOnce(200, page([work('1')], { next_cursor: 'c3' }))
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
      await screen.findByText('https://a.example/1')
      mockFetchOnce(200, page([work('2')]))
      mockFetchOnce(200, { count: 0 })
      await quoteAll()
      await waitFor(() => expect(asked()[0]).toMatch(/without modification dates/))
      await settle()
      expect(exported()).toEqual([])

      confirm.mockReturnValue(true)
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(exported()[0]).toHaveLength(2))
    })

    it('stops past 10,000 articles and asks once, with every warning', async () => {
      const { asked } = mockConfirm(true)
      await renderBrowser(FIRST)
      mockFetchOnce(
        200,
        page(
          Array.from({ length: 10_000 }, (_, i) => work(`many/${i}`)),
          { next_cursor: 'c3', date_filter: 'unsupported' },
        ),
      )
      mockQuote(3)
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(asked()).toHaveLength(1)
      expect(asked()[0]).toMatch(/only the first 10,000/i)
      expect(asked()[0]).toMatch(/without modification dates/)
      expect(asked()[0]).toMatch(/already bought 3/)
      expect(requested()).not.toContain(`${OPENING}&cursor=c3`)
      expect(exported()[0]).toHaveLength(10_000)
    })

    it('takes exactly 10,000 articles without asking', async () => {
      const { confirm } = mockConfirm(true)
      await renderBrowser(FIRST)
      mockFetchOnce(200, page(Array.from({ length: 9_999 }, (_, i) => work(`many/${i}`))))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(confirm).not.toHaveBeenCalled()
      expect(exported()[0]).toHaveLength(10_000)
    })
  })
})
