'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AcquisitionResponse, CorpusResponse } from '@ledewire/node'
import { formatCents, formatDate, formatMicros } from '@/lib/format'

interface Props {
  initialAcquisition: AcquisitionResponse
}

type Action = 'acknowledge' | 'authorize' | 'requote' | 'cancel'
type Exclusion = AcquisitionResponse['exclusions'][number]

const EXCLUSION_LABELS: Record<Exclusion['reason'], string> = {
  excluded_malformed: 'Malformed URL',
  excluded_duplicate: 'Duplicate URL',
  excluded_no_rate: 'No price set by the publisher',
  excluded_free_not_supported: 'Free article (not sold in bulk)',
  excluded_not_deliverable: 'Not deliverable',
  excluded_insufficient_rights: 'Insufficient licensing rights',
  excluded_above_price_ceiling: 'Above the price ceiling',
  excluded_rate_unavailable: 'Price temporarily unavailable',
  excluded_not_sold_in_bulk: 'SEC filing (sold one at a time, not in bulk)',
}

interface ApiError {
  error?: string
  type?: string
  resets_at?: string
}

/** Turns a refused bulk step into guidance the buyer can act on. */
function describeError(data: ApiError): string {
  switch (data.type) {
    case 'quote_expired':
      return 'This quote has expired. Re-quote to price it at today’s rates.'
    case 'daily_spend_cap_reached':
      return data.resets_at
        ? `Your daily spend cap has been reached. It resets ${new Date(data.resets_at).toLocaleString()}.`
        : 'Your daily spend cap has been reached.'
    case 'nothing_to_hold':
      return 'Every article in this Selection was excluded, so there is nothing to buy. Start a new export from the catalog.'
    case 'run_not_started':
      return 'The export run could not start. Nothing was held — it is safe to try again.'
    case 'quote_not_ready':
      return 'The quote is not ready yet. Wait for pricing to finish.'
    case 'quote_in_progress':
      return 'A re-quote is already running. Wait for it to finish.'
    case 'exclusions_unacknowledged':
      return 'Acknowledge the exclusions before approving.'
    case 'invalid_acquisition_state':
      return 'This export changed state in the meantime. The latest status is shown below.'
    default:
      return data.error ?? 'Something went wrong'
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** A count with its noun: "1 article", "3 articles". */
function countOf(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

function exclusionLabel(ex: Exclusion): string {
  return EXCLUSION_LABELS[ex.reason] ?? ex.reason
}

/** Where the export stands, in the Buyer's words. `expired` is judged by the caller. */
function describeStatus(acq: AcquisitionResponse, expired: boolean): string {
  switch (acq.status) {
    case 'authorized':
    case 'acquiring':
      return 'Buying and delivering articles…'
    case 'settled':
      return 'Done'
    case 'cancelled':
      return 'Cancelled'
    case 'failed':
      return 'This export failed'
  }
  if (acq.quote_state === 'pending') return 'Pricing your selection…'
  if (acq.quote_state === 'failed') return 'Pricing failed'
  if (expired) return 'This quote has expired'
  const { expires_at } = acq.quote
  return expires_at
    ? `Ready to approve · quote expires ${new Date(expires_at).toLocaleString()}`
    : 'Ready to approve'
}

export default function ExportDetail({ initialAcquisition }: Props) {
  const [acq, setAcq] = useState(initialAcquisition)
  const [busy, setBusy] = useState<Action | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Expiry is judged against the time of the last state change, not read during render.
  const [checkedAt, setCheckedAt] = useState(() => Date.now())
  const exportUrl = `/api/exports/${encodeURIComponent(acq.id)}`

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(exportUrl)
      if (res.ok) {
        setAcq(await res.json())
      } else {
        setError(describeError(await res.json()))
      }
    } catch {
      setError('Could not refresh the export status. Use Refresh to try again.')
    } finally {
      setCheckedAt(Date.now())
    }
  }, [exportUrl])

  // Poll for as long as the server asks, at the interval it asks for.
  useEffect(() => {
    if (acq.poll_after_seconds === undefined) return
    const timer = setTimeout(refresh, acq.poll_after_seconds * 1000)
    return () => clearTimeout(timer)
  }, [acq, refresh])

  /** Sends one step and shows its answer; resolves to whether it went through. */
  async function send(action: Action): Promise<boolean> {
    try {
      const res = await fetch(`${exportUrl}/${action}`, { method: 'POST' })
      const data = await res.json()
      if (res.ok) {
        setAcq(data)
        return true
      }
      setError(describeError(data))
      if (data.type === 'invalid_acquisition_state') await refresh()
    } catch {
      setError('Network error — please try again')
    }
    return false
  }

  /** Sends the steps in order, stopping at the first refused; the last names the busy button. */
  async function run(...steps: [Action, ...Action[]]) {
    setError(null)
    setBusy(steps[steps.length - 1])
    try {
      for (const step of steps) {
        if (!(await send(step))) break
      }
    } finally {
      setBusy(null)
      setCheckedAt(Date.now())
    }
  }

  const { quote } = acq
  const isQuoted = acq.status === 'quoted'
  const quoteReady = acq.quote_state === 'ready'
  const expired = !!quote.expires_at && new Date(quote.expires_at).getTime() < checkedAt
  const acknowledged = !!quote.exclusions_acknowledged_at
  const maximumHold = formatCents(quote.maximum_chargeable_total_cents)

  const excludedCount = acq.exclusions.reduce((sum, ex) => sum + ex.count, 0)
  const canAuthorize = isQuoted && quoteReady && !expired
  const canRequote = isQuoted && (expired || acq.quote_state === 'failed')
  const canCancel = isQuoted || acq.status === 'authorized' || acq.status === 'acquiring'
  const runOver = acq.status === 'settled' || acq.status === 'failed' || acq.status === 'cancelled'
  // A hold is on offer (an approvable quote) or in place (a running export). Otherwise — an
  // expired quote, or a run that captured or released it — the figure is only what was quoted.
  const holdInPlay = canAuthorize || acq.status === 'authorized' || acq.status === 'acquiring'
  const showCorpus = acq.status === 'settled' || (runOver && acq.delivery.delivered > 0)

  // Approving is one decision for the Buyer. The API still takes the acknowledgement as its
  // own step (ledewire/api ADR 2026-08-24 §3), so the confirmation names what is excluded
  // and confirming sends it first — unless this quote's exclusions are already acknowledged.
  function approve() {
    const excluded =
      excludedCount > 0
        ? `${countOf(excludedCount, 'article')} won't be included: ${acq.exclusions
            .map((ex) => `${exclusionLabel(ex)} (${ex.count})`)
            .join(', ')}.\n\n`
        : ''
    const message = `Approve this export?\n\n${excluded}Up to ${maximumHold} will be held from your wallet; only what is delivered is charged.`
    if (!confirm(message)) return
    if (acknowledged) run('authorize')
    else run('acknowledge', 'authorize')
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-medium text-gray-900">{describeStatus(acq, expired)}</p>
        {acq.poll_after_seconds !== undefined && (
          <span className="text-xs text-gray-500" aria-live="polite">
            Updating…
          </span>
        )}
        <button onClick={refresh} className="ml-auto text-sm text-indigo-600 hover:text-indigo-800">
          Refresh
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-sm px-3 py-2"
        >
          {error}
        </p>
      )}

      <p className="text-sm text-gray-600">
        {acq.submitted_work_count} requested · {acq.work_count} priced ·{' '}
        {countOf(acq.publication_count, 'publication')} · created {formatDate(acq.created_at)}
      </p>

      {quoteReady && (
        <section className="bg-white border border-gray-200 rounded-lg p-4 space-y-1">
          <h2 className="sr-only">Quote</h2>
          <p className="text-2xl font-semibold text-gray-900">
            {holdInPlay ? `Up to ${maximumHold} held` : `Quoted at up to ${maximumHold}`}
          </p>
          <p className="text-sm text-gray-600">
            {formatMicros(quote.firm_micros)} at firm prices +{' '}
            {formatMicros(quote.estimated_micros)} at estimated prices
          </p>
          <p className="text-xs text-gray-500">Only delivered articles are charged.</p>
        </section>
      )}

      {excludedCount > 0 && (
        <section className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          <h2 className="text-sm font-semibold text-gray-900">
            {countOf(excludedCount, 'article')} won&apos;t be included
          </h2>
          <table className="min-w-full text-sm">
            <tbody className="divide-y divide-gray-100">
              {acq.exclusions.map((ex) => (
                <tr key={ex.reason}>
                  <td className="py-2 text-gray-800">{exclusionLabel(ex)}</td>
                  <td className="py-2 text-right font-medium text-gray-800">{ex.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {(canAuthorize || canRequote || canCancel) && (
        <div className="flex flex-wrap items-center gap-4">
          {canAuthorize && (
            <button
              onClick={approve}
              disabled={busy !== null}
              className="px-4 py-2 rounded-md text-sm font-medium text-white bg-green-600 hover:bg-green-700 disabled:opacity-50"
            >
              {busy === 'authorize' ? 'Approving…' : 'Approve & place hold'}
            </button>
          )}
          {canRequote && (
            <button
              onClick={() => run('requote')}
              disabled={busy !== null}
              className="px-4 py-2 rounded-md text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy === 'requote' ? 'Re-quoting…' : 'Re-quote'}
            </button>
          )}
          {canCancel && (
            <button
              onClick={() => {
                const message = isQuoted
                  ? 'Withdraw this quote? No money moves.'
                  : 'Cancel this export? Articles already delivered stay bought; the rest of the hold is released.'
                if (confirm(message)) run('cancel')
              }}
              disabled={busy !== null}
              className="text-sm font-medium text-gray-600 underline hover:text-gray-900 disabled:opacity-50"
            >
              {busy === 'cancel' ? 'Cancelling…' : 'Cancel export'}
            </button>
          )}
        </div>
      )}

      {acq.status !== 'quoted' && (
        <section className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          <h2 className="text-sm font-semibold text-gray-900">Delivery</h2>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <DeliveryCount label="Purchased" value={String(acq.delivery.purchased)} />
            <DeliveryCount label="Delivered" value={String(acq.delivery.delivered)} />
            <DeliveryCount label="Undelivered" value={String(acq.delivery.undelivered)} />
            <DeliveryCount label="Outstanding" value={String(acq.delivery.outstanding)} />
          </dl>
        </section>
      )}

      {showCorpus && <CorpusPanel exportUrl={exportUrl} />}
    </div>
  )
}

function CorpusPanel({ exportUrl }: { exportUrl: string }) {
  const [corpus, setCorpus] = useState<CorpusResponse | null>(null)
  const [building, setBuilding] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    () =>
      fetch(`${exportUrl}/corpus`)
        .then(async (res) => {
          const data = await res.json()
          if (res.ok) setCorpus(data)
          else setError(data.error ?? 'Failed to load the archive status')
        })
        .catch(() => setError('Network error — please try again')),
    [exportUrl],
  )

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (corpus?.poll_after_seconds === undefined) return
    const timer = setTimeout(load, corpus.poll_after_seconds * 1000)
    return () => clearTimeout(timer)
  }, [corpus, load])

  async function build() {
    setError(null)
    setBuilding(true)
    try {
      const res = await fetch(`${exportUrl}/corpus`, { method: 'POST' })
      const data = await res.json()
      if (res.ok) setCorpus(data)
      else setError(data.error ?? 'Failed to build the archive')
    } catch {
      setError('Network error — please try again')
    } finally {
      setBuilding(false)
    }
  }

  return (
    <section className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
      <h2 className="text-sm font-semibold text-gray-900">Archive</h2>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {!corpus ? (
        !error && <p className="text-sm text-gray-500">Checking archive…</p>
      ) : corpus.state === 'ready' ? (
        <div className="space-y-2 text-sm">
          <p className="text-gray-700">
            {corpus.format === 'jsonl_gz' ? 'JSONL (gzip)' : 'tar.gz'}
            {corpus.byte_size != null && ` · ${formatBytes(corpus.byte_size)}`}
            {corpus.expires_at && ` · available until ${formatDate(corpus.expires_at)}`}
          </p>
          <a
            href={`${exportUrl}/download`}
            className="inline-flex px-4 py-2 rounded-md text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700"
          >
            Download archive
          </a>
        </div>
      ) : corpus.state === 'assembling' ? (
        <p className="text-sm text-gray-500">Assembling the archive…</p>
      ) : (
        <div className="space-y-2">
          {corpus.state === 'failed' && (
            <p className="text-sm text-red-600">
              Assembly failed{corpus.failure_reason ? `: ${corpus.failure_reason}` : ''}.
            </p>
          )}
          {corpus.state === 'rebuild_required' && (
            <p className="text-sm text-gray-600">The archive needs to be rebuilt.</p>
          )}
          <button
            onClick={build}
            disabled={building}
            className="px-4 py-2 rounded-md text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            {building ? 'Starting…' : corpus.state === 'failed' ? 'Try again' : 'Build archive'}
          </button>
        </div>
      )}
    </section>
  )
}

function DeliveryCount({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="font-medium text-gray-900">{value}</dd>
    </div>
  )
}
