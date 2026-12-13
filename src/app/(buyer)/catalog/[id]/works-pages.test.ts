import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { openingFilters, requestOpeningPage, type WorksFilters } from './works-pages'

describe('openingFilters', () => {
  const zone = process.env.TZ
  afterEach(() => {
    process.env.TZ = zone
  })

  it('opens on articles from three calendar months before today to today', () => {
    expect(openingFilters(new Date(2026, 11, 13))).toEqual({
      from: '2026-09-13',
      to: '2026-12-13',
      pageKind: 'article',
    })
  })

  it("uses the month's last day where the day doesn't exist three months back", () => {
    expect(openingFilters(new Date(2026, 4, 31)).from).toBe('2026-02-28')
    expect(openingFilters(new Date(2028, 4, 31)).from).toBe('2028-02-29')
    expect(openingFilters(new Date(2026, 11, 31)).from).toBe('2026-09-30')
  })

  it('crosses into the previous year', () => {
    expect(openingFilters(new Date(2027, 1, 5)).from).toBe('2026-11-05')
  })

  it("uses the Buyer's local date, not UTC", () => {
    // 23:30 on 1 March in Los Angeles is already 2 March in UTC.
    process.env.TZ = 'America/Los_Angeles'
    const lateEvening = new Date(2026, 2, 1, 23, 30)
    expect(openingFilters(lateEvening)).toMatchObject({ from: '2025-12-01', to: '2026-03-01' })
  })
})

describe('requestOpeningPage', () => {
  const opening: WorksFilters = { from: '2026-09-13', to: '2026-12-13', pageKind: 'article' }

  function answer(body: object) {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => body,
    } as Response)
  }
  const page = (extra: object) => ({
    works: [],
    next_cursor: null,
    date_filter: 'applied',
    ...extra,
  })
  const requested = () => vi.mocked(global.fetch).mock.calls.map(([url]) => url)

  beforeEach(() => {
    global.fetch = vi.fn()
  })

  it('asks once with the opening filters when the dates were applied', async () => {
    answer(page({ works: [{ url: 'https://a.example/1' }] }))
    const opened = await requestOpeningPage('pub-1', opening)
    expect(requested()).toEqual([
      '/api/publications/pub-1/works?from=2026-09-13&to=2026-12-13&page_kind=article',
    ])
    expect(opened).toMatchObject({ filters: opening, datesDropped: false })
  })

  it('asks again without dates when the publication has none and nothing came back', async () => {
    answer(page({ date_filter: 'unsupported' }))
    answer(page({ date_filter: 'not_requested', works: [{ url: 'https://a.example/1' }] }))
    const opened = await requestOpeningPage('pub-1', opening)
    expect(requested()).toEqual([
      '/api/publications/pub-1/works?from=2026-09-13&to=2026-12-13&page_kind=article',
      '/api/publications/pub-1/works?page_kind=article',
    ])
    expect(opened).toMatchObject({
      filters: { from: '', to: '', pageKind: 'article' },
      datesDropped: true,
      result: { page: { works: [{ url: 'https://a.example/1' }] } },
    })
  })

  it('keeps the dates when an unsupported page still has works or more pages', async () => {
    answer(page({ date_filter: 'unsupported', next_cursor: 'c2' }))
    expect(await requestOpeningPage('pub-1', opening)).toMatchObject({ datesDropped: false })
    answer(page({ date_filter: 'unsupported', works: [{ url: 'https://a.example/1' }] }))
    expect(await requestOpeningPage('pub-1', opening)).toMatchObject({ datesDropped: false })
    expect(requested()).toHaveLength(2)
  })

  it('does not ask again after a failure, or once it has been aborted', async () => {
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('offline'))
    expect(await requestOpeningPage('pub-1', opening)).toMatchObject({
      result: { error: 'Network error — please try again' },
      datesDropped: false,
    })

    const controller = new AbortController()
    vi.mocked(global.fetch).mockImplementationOnce(async () => {
      controller.abort()
      return {
        ok: true,
        status: 200,
        json: async () => page({ date_filter: 'unsupported' }),
      } as Response
    })
    await requestOpeningPage('pub-1', opening, controller.signal)
    expect(requested()).toHaveLength(2)
  })
})
