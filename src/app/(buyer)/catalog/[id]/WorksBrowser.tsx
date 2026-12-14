'use client'

import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import type { PublicationWork, PublicationWorkListResponse } from '@ledewire/node'
import { useExportSelection } from '@/lib/export-selection'
import { formatCount, formatDate } from '@/lib/format'
import { PAGE_KIND_LABELS } from '@/lib/work-labels'
import TopicPills from '@/components/TopicPills'
import { priceLabel } from './estimate'
import { useEstimate } from './use-estimate'
import { useQuoteAll, type QuoteAllStep } from './use-quote-all'
import { countLabel, isComplete, isFinal, useResultPages } from './use-result-pages'
import {
  FIRST_SCREEN_PAGES,
  FIRST_SCREEN_WORKS,
  NO_FILTERS,
  isFiltered,
  openingFilters,
  requestOpeningPage,
  requestPage,
  urlMatches,
  type OpeningPage,
  type PageKindFilter,
  type PageResult,
  type WorksFilters,
} from './works-pages'

interface Props {
  publicationId: string
  publicationName: string
  bulkLicensable: boolean
}

export default function WorksBrowser({ publicationId, publicationName, bulkLicensable }: Props) {
  const selection = useExportSelection()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [pageKind, setPageKind] = useState<PageKindFilter>('')
  const [works, setWorks] = useState<PublicationWork[] | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [dateFilter, setDateFilter] = useState<PublicationWorkListResponse['date_filter'] | null>(
    null,
  )
  // The filters the loaded results came from — "Load more" must reuse them even
  // if the inputs have since been edited.
  const [loadedFilters, setLoadedFilters] = useState<WorksFilters>(NO_FILTERS)
  const [filter, setFilter] = useState('')
  // True from the start: the first page loads on open.
  const [loading, setLoading] = useState(true)
  // Whether these results opened without the opening date range, because the publication has no
  // modification dates. The Buyer chose no range here: the page dropped its own.
  const [datesDropped, setDatesDropped] = useState(false)
  // Whether the opening page's answer is in; until then the filters are locked.
  const [opened, setOpened] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Reading the pages after a short first page, so new results don't open on an empty screen. New
  // results, a quote or leaving the page stop it.
  const [filling, setFilling] = useState(false)
  const fillController = useRef<AbortController | null>(null)
  useEffect(() => () => fillController.current?.abort(), [])

  function stopFilling() {
    fillController.current?.abort()
    setFilling(false)
  }

  const reader = useResultPages(publicationId)
  const quoteAll = useQuoteAll(reader, setError)
  const quotingAll = quoteAll.step !== null

  /** Puts a loaded page (or its failure) on screen; returns whether it loaded. */
  function showResult(result: PageResult, filters: WorksFilters, cursor?: string): boolean {
    setLoading(false)
    if ('error' in result) {
      setError(result.error)
      return false
    }
    const { page } = result
    setWorks((prev) => (cursor && prev ? [...prev, ...page.works] : page.works))
    setNextCursor(page.next_cursor)
    setDateFilter(page.date_filter)
    setLoadedFilters(filters)
    if (cursor) {
      reader.extend(cursor, page)
    } else {
      // New results: count them from their first page, and stop counting the old ones.
      setDatesDropped(false)
      reader.reset(page, filters)
    }
    return true
  }

  /**
   * Shows the pages after `first`, a new result set's first page loaded with `filters`, one at a
   * time, until the screen holds enough works or enough pages were read. A failed page stops it,
   * leaving "Load more" to ask for that page again.
   */
  async function fill(first: PublicationWorkListResponse, filters: WorksFilters) {
    const controller = new AbortController()
    fillController.current = controller
    let works = first.works.length
    let pages = 1
    let cursor = first.next_cursor
    if (!cursor || works >= FIRST_SCREEN_WORKS) return
    setFilling(true)
    try {
      while (cursor && works < FIRST_SCREEN_WORKS && pages < FIRST_SCREEN_PAGES) {
        const result = await requestPage(publicationId, filters, cursor, controller.signal)
        if (controller.signal.aborted) return
        showResult(result, filters, cursor)
        if ('error' in result) return
        works += result.page.works.length
        pages += 1
        cursor = result.page.next_cursor
      }
    } finally {
      if (fillController.current === controller) setFilling(false)
    }
  }

  /** Puts `filters` in the date and page kind inputs. */
  function setInputs(filters: WorksFilters) {
    setFrom(filters.from)
    setTo(filters.to)
    setPageKind(filters.pageKind)
  }

  /** Loads a page of works, and fills the screen after a first one; resolves to whether it loaded. */
  async function load(filters: WorksFilters, cursor?: string): Promise<boolean> {
    if (!cursor) stopFilling()
    setError(null)
    setLoading(true)
    const result = await requestPage(publicationId, filters, cursor)
    const loaded = showResult(result, filters, cursor)
    if (loaded && !cursor && 'page' in result) fill(result.page, filters)
    return loaded
  }

  // Puts the opening page on screen, with the filters it was loaded with in the inputs; their
  // dates are empty when the publication has none to filter by.
  const showFirstPage = useEffectEvent(({ result, filters, datesDropped }: OpeningPage) => {
    setOpened(true)
    setInputs(filters)
    if (!showResult(result, filters) || !('page' in result)) return
    setDatesDropped(datesDropped)
    fill(result.page, filters)
  })

  // Opens on the last three months of articles, the results Buyers mostly want; `loading` starts
  // true for it, and the filters stay locked until it is in, so the Buyer can't type into inputs
  // it then fills. "Today" is the Buyer's, so it is read here in their browser, not while the
  // server renders. The cleanup drops the answer if the browser unmounts (or Strict Mode remounts
  // it) before it is in. The page remounts per publication, so a new `publicationId` never meets
  // the old one's rows.
  useEffect(() => {
    const controller = new AbortController()
    const opening = openingFilters(new Date())
    requestOpeningPage(publicationId, opening, controller.signal).then((first) => {
      if (!controller.signal.aborted) showFirstPage(first)
    })
    return () => controller.abort()
  }, [publicationId])

  function handleSearch(e: React.FormEvent) {
    e.preventDefault()
    load({ from, to, pageKind })
  }

  // Shows the next page, from what a quote read when one has, so the two don't ask for the same
  // page.
  function handleLoadMore() {
    if (!nextCursor) return
    const read = reader.pageReadByQuote(nextCursor)
    if (!read) {
      load(loadedFilters, nextCursor)
      return
    }
    setError(null)
    showResult({ page: read }, loadedFilters, nextCursor)
  }

  // The quote reads every page itself, so filling the screen first would only race it.
  function handleQuoteAll() {
    stopFilling()
    setError(null)
    quoteAll.run(filter)
  }

  // Once results are showing, a new kind reloads them from the first page (no
  // cursor) over the range they came from. If that fails the rows are still the
  // old kind's, so the select goes back to match them.
  async function handlePageKindChange(kind: PageKindFilter) {
    setPageKind(kind)
    if (works && !(await load({ ...loadedFilters, pageKind: kind }))) {
      setPageKind(loadedFilters.pageKind)
    }
  }

  // Clears the date range and page kind and reloads. If that fails the rows are still the
  // filtered ones, so the inputs go back to match them.
  async function handleShowAll() {
    setInputs(NO_FILTERS)
    if (!(await load(NO_FILTERS))) setInputs(loadedFilters)
  }

  const shown = useMemo(() => {
    return (works ?? []).filter((w) => urlMatches(w.url, filter))
  }, [works, filter])

  // The articles read so far that match "Filter by URL"; typing in it asks for nothing new.
  const matchingUrls = useMemo(
    () => (reader.pages?.urls ?? []).filter((url) => urlMatches(url, filter)),
    [reader.pages, filter],
  )
  const matched = matchingUrls.length
  const countText = reader.status && countLabel(matched, reader.status)

  // Priced from a sample once the first screen is in, never beside another result set's count.
  const estimate = useEstimate({
    resultsId: bulkLicensable ? reader.id : null,
    urlFilter: filter,
    matchingUrls,
    ready: !filling && matched > 0,
  })
  const price =
    estimate === undefined || !reader.status
      ? null
      : priceLabel(estimate, matched, isComplete(matched, reader.status))

  // Screen readers hear the count once per result set, when it is final; not on every page read,
  // nor on every key typed in "Filter by URL" after.
  const finalId = isFinal(reader.status) ? reader.id : null
  const [announced, setAnnounced] = useState<{ id: number | null; text: string }>({
    id: null,
    text: '',
  })
  if (finalId !== null && finalId !== announced.id) {
    setAnnounced({ id: finalId, text: `${countText} match` })
  }

  const toSelected = (w: PublicationWork) => ({ url: w.url, publicationId, publicationName })
  const selectedHere = selection.items.filter((w) => w.publicationId === publicationId).length

  return (
    <div className="space-y-4">
      {!bulkLicensable && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-sm px-3 py-2">
          This publication isn&apos;t available for bulk licensing. You can browse its articles but
          not add them to an export.
        </p>
      )}

      <form onSubmit={handleSearch}>
        <fieldset disabled={quotingAll || !opened} className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="works-from" className="block text-xs font-medium text-gray-600">
              From
            </label>
            <input
              id="works-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="mt-1 rounded-md border-gray-300 text-sm shadow-xs"
            />
          </div>
          <div>
            <label htmlFor="works-to" className="block text-xs font-medium text-gray-600">
              To
            </label>
            <input
              id="works-to"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="mt-1 rounded-md border-gray-300 text-sm shadow-xs"
            />
          </div>
          <div>
            <label htmlFor="works-page-kind" className="block text-xs font-medium text-gray-600">
              Page kind
            </label>
            <select
              id="works-page-kind"
              value={pageKind}
              // Locked while loading, so a kind change can't race another response.
              disabled={loading}
              onChange={(e) => handlePageKindChange(e.target.value as PageKindFilter)}
              className="mt-1 rounded-md border-gray-300 text-sm shadow-xs"
            >
              <option value="">All kinds</option>
              {Object.entries(PAGE_KIND_LABELS).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 rounded-md text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            Find articles
          </button>
        </fieldset>
      </form>

      {/* On the page from the start, so a count that is final when the list first shows is heard. */}
      <p className="sr-only" aria-live="polite">
        {announced.text}
      </p>

      {error && (
        <p
          role="alert"
          className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-sm px-3 py-2"
        >
          {error}
        </p>
      )}

      {loading && !works && (
        <p role="status" className="text-sm text-gray-500 py-8 text-center">
          Loading articles…
        </p>
      )}

      {(datesDropped || dateFilter === 'unsupported') && (
        <p className="text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded-sm px-3 py-2">
          {datesDropped
            ? "This publication's articles can't be filtered by date: they have no modification dates."
            : "Articles without modification dates can't be included in a date range. This publication's articles have none, so clear the dates to see them."}
        </p>
      )}

      {works && (
        <>
          {countText && (
            <div className="text-sm text-gray-700">
              <p>
                <span className="font-medium">{countText}</span>
                {price && (
                  <>
                    {' · '}
                    <span>{price.price}</span>
                  </>
                )}
              </p>
              {price?.warning && <p className="text-amber-800">{price.warning}</p>}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="search"
              aria-label="Filter by URL"
              placeholder="Filter by URL"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              disabled={quotingAll}
              className="w-full sm:w-72 rounded-md border-gray-300 text-sm shadow-xs"
            />
            <div className="flex items-center gap-4 text-sm">
              <span className="text-gray-600">{selectedHere} selected from this publication</span>
              {bulkLicensable && (
                <button
                  type="button"
                  onClick={() => selection.addMany(shown.map(toSelected))}
                  disabled={shown.length === 0}
                  className="font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
                >
                  Select all shown
                </button>
              )}
              {bulkLicensable && (works.length > 0 || nextCursor) && (
                <button
                  type="button"
                  onClick={handleQuoteAll}
                  disabled={loading || quotingAll}
                  className="px-3 py-1 rounded-md font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
                >
                  Request quote
                </button>
              )}
              {selection.items.length > 0 && (
                <Link href="/exports/new" className="font-medium text-indigo-600 underline">
                  Review export ({selection.items.length})
                </Link>
              )}
            </div>
          </div>

          {quoteAll.step && <QuoteAllProgress step={quoteAll.step} onStop={quoteAll.stop} />}

          {shown.length === 0 ? (
            <div className="py-8 text-center text-sm space-y-2">
              <p className="text-gray-500">
                {/* A page_kind filter runs per catalog page, so an empty page isn't the end. */}
                {filling
                  ? 'Looking for matching articles…'
                  : nextCursor
                    ? 'No matching articles on this page — load more to keep looking.'
                    : 'No articles found.'}
              </p>
              {isFiltered(loadedFilters) && (
                <button
                  type="button"
                  onClick={handleShowAll}
                  disabled={loading || quotingAll}
                  className="font-medium text-indigo-600 hover:text-indigo-800 underline disabled:opacity-50"
                >
                  Show all articles
                </button>
              )}
            </div>
          ) : (
            <div className="bg-white border border-gray-200 rounded-lg overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="w-10 px-4 py-3">
                      <span className="sr-only">Select</span>
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Article
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Kind
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Topics
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Last modified
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {shown.map((w) => {
                    const checked = selection.has(w.url)
                    return (
                      <tr key={w.url}>
                        <td className="px-4 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${w.url}`}
                            checked={checked}
                            disabled={!bulkLicensable}
                            onChange={() =>
                              checked ? selection.remove(w.url) : selection.add(toSelected(w))
                            }
                            className="rounded-sm border-gray-300 text-indigo-600 disabled:opacity-40"
                          />
                        </td>
                        <td className="px-4 py-2 text-sm text-gray-800 break-all">
                          <a
                            href={w.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-indigo-700 hover:underline"
                          >
                            {w.url}
                          </a>
                        </td>
                        <td className="px-4 py-2 text-sm text-gray-600 whitespace-nowrap">
                          {PAGE_KIND_LABELS[w.page_kind]}
                        </td>
                        <td className="px-4 py-2 text-sm">
                          <TopicPills topics={w.topics} />
                        </td>
                        <td className="px-4 py-2 text-sm text-gray-500 whitespace-nowrap">
                          {formatDate(w.last_mod)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {nextCursor && (
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loading || filling || quotingAll}
              className="px-4 py-2 rounded-md border border-gray-300 text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50"
            >
              {loading || filling ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </div>
  )
}

/** What a quote request for all results is doing. It can be stopped while it gathers. */
function QuoteAllProgress({ step, onStop }: { step: QuoteAllStep; onStop: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-3 text-sm text-indigo-900">
      <p role="status">
        {step.name === 'quoting' ? 'Preparing your quote…' : gatheringMessage(step)}
      </p>
      {step.name === 'gathering' && (
        <button
          type="button"
          onClick={onStop}
          className="font-medium text-indigo-700 hover:text-indigo-900 underline"
        >
          Stop
        </button>
      )}
    </div>
  )
}

function gatheringMessage({ found, waitSeconds }: Extract<QuoteAllStep, { name: 'gathering' }>) {
  const count = `${formatCount(found)} ${found === 1 ? 'article' : 'articles'} found so far`
  if (waitSeconds === undefined) return `Gathering articles… ${count}.`
  return `${count}. Too many requests — waiting ${waitSeconds} ${waitSeconds === 1 ? 'second' : 'seconds'} to continue.`
}
