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

/** Answers the next request only when the returned function is called. */
function mockFetchLater(body: object) {
  let resolve!: (r: Response) => void
  vi.mocked(global.fetch).mockReturnValueOnce(new Promise((r) => (resolve = r)))
  return () => resolve({ ok: true, status: 200, json: async () => body } as Response)
}

/** Gives anything still running the time to send its next requests. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))

/**
 * Renders the browser and waits for the first page it loads on open, which answers `first`. The
 * pages after it, which it reads to fill a short first screen, answer `rest`. When the first page
 * fills the screen, its price estimate has been sent by the time this returns; one that waits for
 * a short screen to fill is sent later.
 */
async function renderBrowser({
  first = page([]),
  rest = [] as object[],
  bulkLicensable = true,
} = {}) {
  mockFetchOnce(200, first)
  for (const body of rest) mockFetchOnce(200, body)
  mount({ bulkLicensable })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Find articles' })).toBeEnabled())
  // React runs that render's effects on a later task. Waiting one out means a price estimate it
  // starts has taken its answer from the queue before the test adds the next one.
  await settle()
}

/** Works enough to fill the first screen, so no page after the first is read to fill it. */
const SCREENFUL = Array.from({ length: 20 }, (_, i) => ({
  url: `https://a.example/filler/${i}`,
  last_mod: null,
}))

/** Four more empty pages after an empty first one, which ends filling the first screen. */
const EMPTY_FILL = [3, 4, 5, 6].map((n) => page([], { next_cursor: `c${n}` }))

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

/** The URLs the browser requested, in order, leaving out price estimates. */
const requested = () =>
  vi
    .mocked(global.fetch)
    .mock.calls.map(([url]) => url)
    .filter((url) => url !== '/api/estimates')

const stored = () => JSON.parse(sessionStorage.getItem('lw_export_selection') ?? '[]')

describe('WorksBrowser', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
    // A request no test answers never answers, as a page still loading.
    global.fetch = vi.fn(() => new Promise<Response>(() => {}))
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
        first: page([{ url: 'https://a.example/1', last_mod: null }, ...SCREENFUL], {
          date_filter: 'not_requested',
          next_cursor: 'c2',
        }),
      })
      expect(requested().slice(0, 2)).toEqual([
        OPENING,
        '/api/publications/pub-1/works?page_kind=article',
      ])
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

  describe('counting matching articles', () => {
    const work = (path: string) => ({ url: `https://a.example/${path}`, last_mod: null })
    const many = (n: number, prefix = 'many') =>
      Array.from({ length: n }, (_, i) => work(`${prefix}/${i}`))
    const announced = () => document.querySelector('[aria-live="polite"]')!.textContent

    it('counts the articles loaded, and reads no further pages on its own', async () => {
      await renderBrowser({ first: page(many(20), { next_cursor: 'c2' }) })
      expect(screen.getByText('20+ articles so far')).toBeInTheDocument()
      await settle()
      expect(requested()).toEqual([OPENING])
      expect(announced()).toBe('')
    })

    it('says 1 article for one', async () => {
      await renderBrowser({ first: page([work('1')]) })
      expect(screen.getByText('1 article')).toBeInTheDocument()
    })

    it('fills a short first screen from the pages after it, until it has 20 works', async () => {
      await renderBrowser({
        first: page([work('1')], { next_cursor: 'c2' }),
        rest: [
          page(many(10, 'b'), { next_cursor: 'c3' }),
          page(many(10, 'c'), { next_cursor: 'c4' }),
        ],
      })
      expect(await screen.findByText('21+ articles so far')).toBeInTheDocument()
      for (const url of ['1', 'b/0', 'c/9']) {
        expect(screen.getByText(`https://a.example/${url}`)).toBeInTheDocument()
      }
      await settle()
      expect(requested()).toEqual([OPENING, `${OPENING}&cursor=c2`, `${OPENING}&cursor=c3`])
      expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled()
    })

    it('reads at most 5 pages to fill the first screen', async () => {
      await renderBrowser({
        first: page([work('1')], { next_cursor: 'c2' }),
        rest: ['2', '3', '4', '5'].map((n) => page([work(n)], { next_cursor: `c${+n + 1}` })),
      })
      expect(await screen.findByText('5+ articles so far')).toBeInTheDocument()
      await settle()
      expect(requested()).toHaveLength(5)
      expect(requested().at(-1)).toBe(`${OPENING}&cursor=c5`)
      expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled()
    })

    it('says it is still looking while an empty first screen fills', async () => {
      mockFetchOnce(200, page([], { next_cursor: 'c2' }))
      mount()
      expect(await screen.findByText('Looking for matching articles…')).toBeInTheDocument()
      expect(screen.queryByText(/load more to keep looking/)).not.toBeInTheDocument()
    })

    it('stops filling at the last page, where the count is final', async () => {
      await renderBrowser({
        first: page([], { next_cursor: 'c2' }),
        rest: [page([work('1'), work('2')])],
      })
      expect(await screen.findByText('2 articles')).toBeInTheDocument()
      expect(announced()).toBe('2 articles match')
      expect(screen.queryByText('No articles found.')).not.toBeInTheDocument()
    })

    it('fills after Find articles too', async () => {
      await renderBrowser({ first: page(many(20)) })
      mockFetchOnce(200, page([work('new')], { next_cursor: 'n2' }))
      mockFetchOnce(200, page([work('new2')]))
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      expect(await screen.findByText('2 articles')).toBeInTheDocument()
      expect(requested().slice(1)).toEqual([OPENING, `${OPENING}&cursor=n2`])
    })

    it('keeps what it filled when a page fails, and Load more continues from that page', async () => {
      mockFetchOnce(200, page([work('1')], { next_cursor: 'c2' }))
      mockFetchOnce(502, { error: 'Catalog unavailable' })
      mount()
      await screen.findByText('https://a.example/1')
      await waitFor(() => expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled())
      expect(screen.getByText('1+ articles so far')).toBeInTheDocument()

      mockFetchOnce(200, page([work('2')]))
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
      expect(await screen.findByText('2 articles')).toBeInTheDocument()
      expect(requested()).toEqual([OPENING, `${OPENING}&cursor=c2`, `${OPENING}&cursor=c2`])
    })

    it('adds what Load more loads to the count', async () => {
      await renderBrowser({ first: page(many(20), { next_cursor: 'c2' }) })
      mockFetchOnce(200, page([work('more')]))
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
      expect(await screen.findByText('21 articles')).toBeInTheDocument()
    })

    it('starts over for new results, and the old ones never change the new count', async () => {
      mockFetchOnce(200, page([work('1')], { next_cursor: 'c2' }))
      const old = mockFetchLater(page(many(5, 'old')))
      mount()
      await screen.findByText('1+ articles so far')

      mockFetchOnce(200, page([work('new')]))
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      expect(await screen.findByText('1 article')).toBeInTheDocument()
      expect(vi.mocked(global.fetch).mock.calls[1][1]!.signal!.aborted).toBe(true)
      old()
      await settle()
      expect(screen.getByText('1 article')).toBeInTheDocument()
      expect(screen.queryByText('https://a.example/old/0')).not.toBeInTheDocument()
    })

    it('starts over when the page kind changes', async () => {
      await renderBrowser({ first: page([work('1'), work('2')]) })
      await screen.findByText('2 articles')
      mockFetchOnce(200, page([work('m1'), work('m2'), work('m3')]))
      await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Media')
      expect(await screen.findByText('3 articles')).toBeInTheDocument()
    })

    it('counts only what matches "Filter by URL", asking for nothing new', async () => {
      await renderBrowser({
        first: page([work('sports/1'), work('news/1'), work('sports/2')]),
      })
      await screen.findByText('3 articles')
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'sports')
      expect(screen.getByText('2 articles')).toBeInTheDocument()
      expect(requested()).toHaveLength(1)
    })

    it('announces a count that is final when the list first shows', async () => {
      mockFetchOnce(200, page([work('1'), work('2')]))
      mount()
      // The live region is on the page before the count, so screen readers hear it arrive.
      expect(document.querySelector('[aria-live="polite"]')).toBeInTheDocument()
      await screen.findByText('2 articles')
      expect(announced()).toBe('2 articles match')
    })

    it('announces the count once, not on each key typed in "Filter by URL"', async () => {
      await renderBrowser({ first: page([work('sports/1'), work('news/1')]) })
      expect(announced()).toBe('2 articles match')
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'sports')
      expect(screen.getByText('1 article')).toBeInTheDocument()
      expect(announced()).toBe('2 articles match')
    })

    it('stops filling when the Buyer leaves the page', async () => {
      mockFetchOnce(200, page([work('1')], { next_cursor: 'c2' }))
      const answer = mockFetchLater(page([work('2')], { next_cursor: 'c3' }))
      const { unmount } = mount()
      await screen.findByText('1+ articles so far')
      unmount()
      expect(vi.mocked(global.fetch).mock.lastCall![1]!.signal!.aborted).toBe(true)
      answer()
      await settle()
      expect(requested()).toEqual([OPENING, `${OPENING}&cursor=c2`])
    })

    describe('with a quote', () => {
      const quoteAll = () => userEvent.click(screen.getByRole('button', { name: 'Request quote' }))

      it('adds what the quote read; Stop keeps "so far", and Load more reuses its page', async () => {
        await renderBrowser({ first: page(many(20), { next_cursor: 'c2' }) })
        mockFetchOnce(200, page([work('x')], { next_cursor: 'c3' }))
        await quoteAll()
        await screen.findByText(/21 articles found so far/)
        await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
        expect(await screen.findByText('21+ articles so far')).toBeInTheDocument()

        await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
        expect(await screen.findByText('https://a.example/x')).toBeInTheDocument()
        expect(requested()).toEqual([OPENING, `${OPENING}&cursor=c2`, `${OPENING}&cursor=c3`])
      })

      it('stops filling the screen, and reads the pages itself', async () => {
        mockFetchOnce(200, page([work('1')], { next_cursor: 'c2' }))
        mount()
        await screen.findByText('https://a.example/1')
        await quoteAll()
        expect(vi.mocked(global.fetch).mock.calls[1][1]!.signal!.aborted).toBe(true)
        await waitFor(() =>
          expect(requested()).toEqual([OPENING, `${OPENING}&cursor=c2`, `${OPENING}&cursor=c2`]),
        )
      })

      it('stops reading at once on Stop, and Load more then asks for the page itself', async () => {
        await renderBrowser({ first: page(many(20), { next_cursor: 'c2' }) })
        const late = mockFetchLater(page([work('late')]))
        await quoteAll()
        await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
        const quoteRead = vi
          .mocked(global.fetch)
          .mock.calls.find(([url]) => url === `${OPENING}&cursor=c2`)!
        expect(quoteRead[1]!.signal!.aborted).toBe(true)

        mockFetchOnce(200, page([work('more')]))
        await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
        expect(await screen.findByText('21 articles')).toBeInTheDocument()
        late()
        await settle()
        expect(screen.getByText('21 articles')).toBeInTheDocument()
        expect(screen.queryByText('https://a.example/late')).not.toBeInTheDocument()
      })

      it('keeps "so far" when Filter by URL narrows a capped count', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(false)
        await renderBrowser({ first: page(many(20), { next_cursor: 'c2' }) })
        mockFetchOnce(200, page(many(10_000, 'b'), { next_cursor: 'c3' }))
        mockFetchOnce(200, { count: 0 })
        await quoteAll()
        await screen.findByText('10,000+ articles')
        await waitFor(() => expect(screen.getByLabelText('Filter by URL')).toBeEnabled())
        await userEvent.type(screen.getByLabelText('Filter by URL'), 'many/')
        expect(screen.getByText('20+ articles so far')).toBeInTheDocument()
      })

      it('says 10,000+ once the quote stops at more than an export can hold', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(false)
        await renderBrowser({ first: page(many(20), { next_cursor: 'c2' }) })
        mockFetchOnce(200, page(many(10_000, 'b'), { next_cursor: 'c3' }))
        mockFetchOnce(200, { count: 0 })
        await quoteAll()
        expect(await screen.findByText('10,000+ articles')).toBeInTheDocument()
        await settle()
        expect(requested()).not.toContain(`${OPENING}&cursor=c3`)
      })
    })
  })

  describe('estimating the price', () => {
    const work = (path: string) => ({ url: `https://a.example/${path}`, last_mod: null })
    const many = (n: number, prefix = 'many') =>
      Array.from({ length: n }, (_, i) => work(`${prefix}/${i}`))
    const priced = { average_price_micros: 52_000, priced_count: 50, unpriced_count: 0 }

    /** The URLs each `POST /api/estimates` priced. */
    const estimated = () =>
      vi
        .mocked(global.fetch)
        .mock.calls.filter(([url]) => url === '/api/estimates')
        .map(([, init]) => JSON.parse(init?.body as string).urls)

    it('prices a sample once the first screen is in, and gives the average while the count grows', async () => {
      await renderBrowser({ first: page(many(20), { next_cursor: 'c2' }), rest: [priced] })
      expect(await screen.findByText('about $0.05 per article (estimate)')).toBeInTheDocument()
      expect(screen.getByText('20+ articles so far')).toBeInTheDocument()
      expect(estimated()).toEqual([many(20).map((w) => w.url)])
      expect(requested()).not.toContain('/api/exports')
    })

    it('waits for the first screen to fill, then samples everything on it', async () => {
      await renderBrowser({
        first: page([work('1')], { next_cursor: 'c2' }),
        rest: [page([work('2')]), priced],
      })
      await screen.findByText(/per article/)
      expect(vi.mocked(global.fetch).mock.calls.map(([url]) => url)).toEqual([
        OPENING,
        `${OPENING}&cursor=c2`,
        '/api/estimates',
      ])
      expect(estimated()).toEqual([['https://a.example/1', 'https://a.example/2']])
    })

    it('adds the rough total once the count is final', async () => {
      await renderBrowser({ first: page(many(1000)), rest: [priced] })
      expect(
        await screen.findByText('about $0.05 per article · about $52.00 in all (estimate)'),
      ).toBeInTheDocument()
      expect(estimated()[0]).toHaveLength(50)
    })

    it('says some articles may not be available when part of the sample has no price', async () => {
      await renderBrowser({
        first: page(many(10)),
        rest: [{ average_price_micros: 50_000, priced_count: 8, unpriced_count: 2 }],
      })
      expect(
        await screen.findByText('about $0.05 per article · about $0.40 in all (estimate)'),
      ).toBeInTheDocument()
      expect(screen.getByText('Some articles may not be available to buy.')).toBeInTheDocument()
    })

    it('says "Price unavailable" when nothing in the sample has a price, never $0.00', async () => {
      await renderBrowser({
        first: page(many(10)),
        rest: [{ average_price_micros: null, priced_count: 0, unpriced_count: 10 }],
      })
      expect(await screen.findByText('Price unavailable')).toBeInTheDocument()
      expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument()
    })

    it('says "Price unavailable" when the estimate fails, and a quote still works', async () => {
      mockFetchOnce(200, page(many(2)))
      mockFetchOnce(503, { error: 'try again', type: 'estimate_unavailable' })
      mount()
      expect(await screen.findByText('Price unavailable')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      mockFetchOnce(200, { count: 0 })
      mockFetchOnce(201, { id: 'acq-1' })
      await userEvent.click(screen.getByRole('button', { name: 'Request quote' }))
      await waitFor(() => expect(push).toHaveBeenCalledWith('/exports/acq-1'))
    })

    it('prices nothing where articles cannot be licensed in bulk', async () => {
      await renderBrowser({ first: page(many(10)), bulkLicensable: false })
      await settle()
      expect(screen.getByText('10 articles')).toBeInTheDocument()
      expect(estimated()).toEqual([])
      expect(screen.queryByText(/per article|Price unavailable/)).not.toBeInTheDocument()
    })

    it('prices nothing when no article matches', async () => {
      await renderBrowser({ first: page([]) })
      await settle()
      expect(estimated()).toEqual([])
    })

    it('replaces the estimate for new results, and never shows an old one beside them', async () => {
      await renderBrowser({ first: page(many(10, 'old')), rest: [priced] })
      await screen.findByText(/per article/)

      mockFetchOnce(200, page(many(5, 'new')))
      const late = mockFetchLater({ ...priced, average_price_micros: 2_000_000 })
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      await screen.findByText('5 articles')
      expect(screen.queryByText(/per article/)).not.toBeInTheDocument()
      expect(estimated().at(-1)).toEqual(many(5, 'new').map((w) => w.url))

      late()
      expect(
        await screen.findByText('about $2.00 per article · about $10.00 in all (estimate)'),
      ).toBeInTheDocument()
    })

    it('re-estimates once typing in "Filter by URL" pauses, from the matching articles only', async () => {
      await renderBrowser({
        first: page([...many(5, 'sports'), ...many(5, 'news')]),
        rest: [priced, { ...priced, average_price_micros: 1_000_000 }],
      })
      await screen.findByText(/per article/)
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'sports')
      expect(
        await screen.findByText('about $1.00 per article · about $5.00 in all (estimate)'),
      ).toBeInTheDocument()
      expect(estimated()).toHaveLength(2)
      expect(estimated()[1]).toEqual(many(5, 'sports').map((w) => w.url))
      expect(requested()).not.toContain('/api/exports')
    })

    it('shows no price beside the count while typing in "Filter by URL" pauses', async () => {
      await renderBrowser({ first: page(many(10)), rest: [priced] })
      await screen.findByText(/per article/)
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'many/1')
      expect(screen.getByText('1 article')).toBeInTheDocument()
      expect(screen.queryByText(/per article/)).not.toBeInTheDocument()
    })

    it('leaves the total out while a capped count, narrowed, reads "so far"', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false)
      await renderBrowser({ first: page(many(20, 'a'), { next_cursor: 'c2' }), rest: [priced] })
      await screen.findByText(/per article/)
      mockFetchOnce(200, page(many(10_000, 'b'), { next_cursor: 'c3' }))
      mockFetchOnce(200, { count: 0 })
      await userEvent.click(screen.getByRole('button', { name: 'Request quote' }))
      await screen.findByText('10,000+ articles')
      expect(screen.getByText(/in all/)).toBeInTheDocument()

      mockFetchOnce(200, priced)
      await waitFor(() => expect(screen.getByLabelText('Filter by URL')).toBeEnabled())
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'a/')
      expect(await screen.findByText('about $0.05 per article (estimate)')).toBeInTheDocument()
      expect(screen.getByText('20+ articles so far')).toBeInTheDocument()
    })

    it('never prices the same results twice', async () => {
      await renderBrowser({
        first: page([...many(20, 'sports'), work('news/1')], { next_cursor: 'c2' }),
        rest: [priced, priced],
      })
      await screen.findByText(/per article/)
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'sports')
      await waitFor(() => expect(estimated()).toHaveLength(2))
      await userEvent.clear(screen.getByLabelText('Filter by URL'))

      mockFetchOnce(200, page([work('more')]))
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
      await screen.findByText('https://a.example/more')
      await act(() => new Promise((r) => setTimeout(r, 600)))
      expect(estimated()).toHaveLength(2)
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
      await renderBrowser({ first: page([], { next_cursor: 'c2' }), rest: EMPTY_FILL })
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
      first: page([{ url: 'https://a.example/1', last_mod: null }, ...SCREENFUL], {
        next_cursor: 'c2',
      }),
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
    await setDates('2026-01-01', '')
    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/1', last_mod: null }, ...SCREENFUL], { next_cursor: 'c2' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    await screen.findByText('https://a.example/1')
    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/2', last_mod: null }], { next_cursor: 'c3' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('https://a.example/2')

    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/9', last_mod: null }, ...SCREENFUL], { next_cursor: 'c9' }),
    )
    await userEvent.selectOptions(screen.getByLabelText('Page kind'), 'Media')

    expect(await screen.findByText('https://a.example/9')).toBeInTheDocument()
    expect(requested()).toContain('/api/publications/pub-1/works?from=2026-01-01&page_kind=media')
    expect(screen.queryByText('https://a.example/1')).not.toBeInTheDocument()
    expect(screen.queryByText('https://a.example/2')).not.toBeInTheDocument()

    mockFetchOnce(200, page([{ url: 'https://a.example/10', last_mod: null }]))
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
    for (const body of [page([], { next_cursor: 'c2' }), ...EMPTY_FILL]) mockFetchOnce(200, body)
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
    await setDates('2026-01-01', '')
    mockFetchOnce(
      200,
      page([{ url: 'https://a.example/1', last_mod: null }, ...SCREENFUL], { next_cursor: 'c2' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
    await screen.findByText('https://a.example/1')
    await userEvent.clear(screen.getByLabelText('From'))
    mockFetchOnce(200, page([{ url: 'https://a.example/2', last_mod: null }]))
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
      first: page([{ url: 'https://a.example/1', last_mod: null }, ...SCREENFUL], {
        next_cursor: 'c2',
      }),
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

    it('requests one quote from every page read, without reading them again', async () => {
      const confirm = vi.spyOn(window, 'confirm')
      await renderBrowser({
        first: page([work('1')], { next_cursor: 'c2' }),
        rest: [page([], { next_cursor: 'c3' }), page([work('1'), work('2')])],
      })
      await screen.findByText('2 articles')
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
    })

    const stop = () => userEvent.click(screen.getByRole('button', { name: 'Stop' }))

    const FIRST = { first: page([work('1')], { next_cursor: 'c2' }) }
    /** A first page that fills the screen, so only the quote reads the pages after it. */
    const FULL = { first: page([work('1'), ...SCREENFUL], { next_cursor: 'c2' }) }
    const many = (n: number) => Array.from({ length: n }, (_, i) => work(`many/${i}`))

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
      mockFetchOnce(200, page([work('2')]))
      await userEvent.click(screen.getByRole('button', { name: 'Find articles' }))
      await screen.findByText('2 articles')
      await userEvent.clear(screen.getByLabelText('From'))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(requested()).toContain(
        '/api/publications/pub-1/works?from=2026-01-01&page_kind=article&cursor=c2',
      )
      expect(exported()).toEqual([['https://a.example/1', 'https://a.example/2']])
    })

    it('sends only URLs matching "Filter by URL", from every page', async () => {
      await renderBrowser({
        first: page([work('sports/1'), work('news/1')], { next_cursor: 'c2' }),
        rest: [page([work('news/2'), work('sports/2')])],
      })
      await screen.findByText('4 articles')
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'SPORTS')
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(exported()).toEqual([['https://a.example/sports/1', 'https://a.example/sports/2']])
    })

    it('says so and asks for no quote when nothing matches', async () => {
      await renderBrowser({ ...FIRST, rest: [page([work('2')])] })
      await screen.findByText('2 articles')
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'zzz')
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
      await renderBrowser(FULL)
      const answer = mockFetchLater(page([work('2')]))
      await quoteAll()

      expect(await screen.findByText(/21 articles found so far/)).toBeInTheDocument()
      for (const label of ['From', 'To', 'Page kind', 'Filter by URL']) {
        expect(screen.getByLabelText(label)).toBeDisabled()
      }
      for (const name of ['Find articles', 'Load more', 'Request quote']) {
        expect(screen.getByRole('button', { name })).toBeDisabled()
      }

      mockQuote()
      answer()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(requested().filter((url) => url === `${OPENING}&cursor=c2`)).toHaveLength(1)
    })

    it('stops the quote, keeps what it read, then quotes on from there', async () => {
      await renderBrowser(FULL)
      mockFetchOnce(200, page([work('news/2')], { next_cursor: 'c3' }))
      await quoteAll()
      await screen.findByText(/22 articles found so far/)
      await stop()
      expect(screen.queryByText(/found so far/)).not.toBeInTheDocument()
      expect(await screen.findByText('22+ articles so far')).toBeInTheDocument()
      expect(exported()).toEqual([])

      // The new text applies to everything read so far.
      await userEvent.type(screen.getByLabelText('Filter by URL'), 'news')
      const before = requested().length
      mockFetchOnce(200, page([work('news/3')]))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(requested().slice(before)).toEqual([
        `${OPENING}&cursor=c3`,
        '/api/purchases/matches',
        '/api/exports',
      ])
      expect(exported()).toEqual([['https://a.example/news/2', 'https://a.example/news/3']])
    })

    it('starts over after a new search', async () => {
      // c3 never answers, so the quote is still gathering when it stops.
      await renderBrowser({ ...FIRST, rest: [page([work('old')], { next_cursor: 'c3' })] })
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

    it('continues from pages loaded after filling the screen stopped', async () => {
      mockFetchOnce(200, FIRST.first)
      mockFetchOnce(500, { error: 'boom' })
      mount()
      await screen.findByText('https://a.example/1')
      await settle()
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

    it('waits out a rate limit, then reads the same page again', async () => {
      await renderBrowser(FULL)
      mockFetchOnce(429, { error: 'slow down' }, { 'Retry-After': '1' })
      mockFetchOnce(200, page([work('2')]))
      mockQuote()
      await quoteAll()
      expect(await screen.findByText(/waiting 1 second/i)).toBeInTheDocument()
      await waitFor(() => expect(push).toHaveBeenCalled(), { timeout: 3000 })
      expect(requested().slice(1, 3)).toEqual([`${OPENING}&cursor=c2`, `${OPENING}&cursor=c2`])
    })

    it('waits a minute when the rate limit does not say, and can be stopped', async () => {
      await renderBrowser(FULL)
      mockFetchOnce(429, { error: 'slow down' })
      await quoteAll()
      expect(await screen.findByText(/waiting 60 seconds/i)).toBeInTheDocument()
      await stop()
      await settle()
      expect(screen.getByRole('button', { name: 'Request quote' })).toBeEnabled()
      expect(exported()).toEqual([])
    })

    it('shows why gathering failed, then continues from the last page that loaded', async () => {
      await renderBrowser(FULL)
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
      expect(exported()[0]).toHaveLength(22)
      expect(exported()[0]).toContain('https://a.example/2')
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
      mockFetchOnce(200, FIRST.first)
      mockFetchOnce(502, { error: 'Catalog unavailable' })
      mount()
      await screen.findByText('https://a.example/1')
      await settle()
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
        rest: EMPTY_FILL,
      })
      await screen.findByText('0+ articles so far')
      mockFetchOnce(200, page([]))
      await quoteAll()
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(/No articles match/)
      expect(alert).toHaveTextContent(/without modification dates/)
    })

    it('asks for no quote when the Buyer declines the first 10,000', async () => {
      const { asked } = mockConfirm(false)
      await renderBrowser(FULL)
      mockFetchOnce(200, page(many(10_000)))
      mockFetchOnce(200, { count: 0 })
      await quoteAll()
      await waitFor(() => expect(asked()[0]).toMatch(/only the first 10,000/i))
      await settle()
      expect(exported()).toEqual([])
    })

    it('asks when a page read earlier could not be searched by date', async () => {
      const { confirm, asked } = mockConfirm(false)
      await renderBrowser({
        first: page([], { date_filter: 'unsupported', next_cursor: 'c2' }),
        rest: [page([work('1')], { next_cursor: 'c3' }), page([work('2')])],
      })
      await screen.findByText('2 articles')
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
      await renderBrowser(FULL)
      mockFetchOnce(200, page(many(10_000), { next_cursor: 'c3', date_filter: 'unsupported' }))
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
      await renderBrowser(FULL)
      mockFetchOnce(200, page(many(10_000 - 21)))
      mockQuote()
      await quoteAll()
      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(confirm).not.toHaveBeenCalled()
      expect(exported()[0]).toHaveLength(10_000)
    })
  })
})
