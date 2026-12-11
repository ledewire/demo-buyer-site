'use client'

import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import Link from 'next/link'
import type { PublicationWork, PublicationWorkListResponse } from '@ledewire/node'
import { useExportSelection } from '@/lib/export-selection'
import { formatDate } from '@/lib/format'
import { PAGE_KIND_LABELS } from '@/lib/work-labels'
import TopicPills from '@/components/TopicPills'
import { usePurchaseAll, type PurchaseStep } from './use-purchase-all'
import {
  requestPage,
  urlMatches,
  type PageKindFilter,
  type PageResult,
  type WorksFilters,
} from './works-pages'

/** No date range and every page kind: what the browser opens on. */
const NO_FILTERS: WorksFilters = { from: '', to: '', pageKind: '' }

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
  // How many pages of these results are loaded, and whether any of them left articles out for
  // having no modification dates.
  const [pagesLoaded, setPagesLoaded] = useState(0)
  const [undated, setUndated] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const purchase = usePurchaseAll(publicationId, setError)
  const purchasing = purchase.step !== null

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
    setPagesLoaded((n) => (cursor ? n + 1 : 1))
    const pageUndated = page.date_filter === 'unsupported'
    setUndated((prev) => (cursor ? prev || pageUndated : pageUndated))
    // Different results: what was gathered from the old ones doesn't belong to them.
    if (!cursor) purchase.discard()
    return true
  }

  /** Loads a page of works; resolves to whether it loaded. */
  async function load(filters: WorksFilters, cursor?: string): Promise<boolean> {
    setError(null)
    setLoading(true)
    return showResult(await requestPage(publicationId, filters, cursor), filters, cursor)
  }

  // Opens on the first page with no filters, so the Buyer sees articles straight away;
  // `loading` starts true for it. The cleanup drops the answer if the browser unmounts (or
  // Strict Mode remounts it) before it is in. The page remounts per publication, so a new
  // `publicationId` never meets the old one's rows.
  const showFirstPage = useEffectEvent((result: PageResult) => showResult(result, NO_FILTERS))
  useEffect(() => {
    const controller = new AbortController()
    requestPage(publicationId, NO_FILTERS, undefined, controller.signal).then((result) => {
      if (!controller.signal.aborted) showFirstPage(result)
    })
    return () => controller.abort()
  }, [publicationId])

  function handleSearch(e: React.FormEvent) {
    e.preventDefault()
    load({ from, to, pageKind })
  }

  function handlePurchaseAll() {
    setError(null)
    purchase.run(
      {
        count: pagesLoaded,
        urls: (works ?? []).map((w) => w.url),
        cursor: nextCursor,
        undated,
      },
      loadedFilters,
      filter,
    )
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

  const shown = useMemo(() => {
    return (works ?? []).filter((w) => urlMatches(w.url, filter))
  }, [works, filter])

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
        <fieldset disabled={purchasing} className="flex flex-wrap items-end gap-3">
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

      {dateFilter === 'unsupported' && (
        <p className="text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded-sm px-3 py-2">
          This publication has no modification dates; the date range was ignored.
        </p>
      )}

      {works && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="search"
              aria-label="Filter by URL"
              placeholder="Filter by URL"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              disabled={purchasing}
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
                  onClick={handlePurchaseAll}
                  disabled={loading || purchasing}
                  className="px-3 py-1 rounded-md font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
                >
                  Purchase all results
                </button>
              )}
              {selection.items.length > 0 && (
                <Link href="/exports/new" className="font-medium text-indigo-600 underline">
                  Review export ({selection.items.length})
                </Link>
              )}
            </div>
          </div>

          {purchase.step && <PurchaseProgress step={purchase.step} onStop={purchase.stop} />}

          {shown.length === 0 ? (
            <p className="text-sm text-gray-500 py-8 text-center">
              {/* A page_kind filter runs per catalog page, so an empty page isn't the end. */}
              {nextCursor
                ? 'No matching articles on this page — load more to keep looking.'
                : 'No articles found.'}
            </p>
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
              onClick={() => load(loadedFilters, nextCursor)}
              disabled={loading || purchasing}
              className="px-4 py-2 rounded-md border border-gray-300 text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50"
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </div>
  )
}

/** What a purchase of all results is doing. It can be stopped until it asks for the quote. */
function PurchaseProgress({ step, onStop }: { step: PurchaseStep; onStop: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-3 text-sm text-indigo-900">
      <p role="status">
        {step.name === 'quoting' ? 'Requesting a quote…' : gatheringMessage(step)}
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

function gatheringMessage({ found, waitSeconds }: Extract<PurchaseStep, { name: 'gathering' }>) {
  const count = `${found.toLocaleString('en-US')} ${found === 1 ? 'article' : 'articles'} found so far`
  if (waitSeconds === undefined) return `Gathering articles… ${count}.`
  return `${count}. Too many requests — waiting ${waitSeconds} ${waitSeconds === 1 ? 'second' : 'seconds'} to continue.`
}
