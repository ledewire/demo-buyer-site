import { useId, type ReactNode } from 'react'
import Link from 'next/link'
import type { UserSpendCap } from '@ledewire/node'
import type { WindowTotals } from '@/lib/company-activity'
import { formatCents } from '@/lib/format'
import { formatResetTime } from '@/lib/spend-cap'

interface Props {
  /** The signed-in admin's own spend cap, or null when it couldn't be read. */
  spendCap: UserSpendCap | null
  /** The Company's last 30 days, or null when they couldn't be read. */
  last30: WindowTotals | null
  /** The admin's own membership id, for the link to where their limit is set. */
  membershipId: string
}

const NOTE = 'text-sm text-gray-500'
const LINK = 'text-sm text-blue-600 hover:underline'

function Figure({
  label,
  value,
  children,
}: {
  label: string
  value: string
  children?: ReactNode
}) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="px-4 py-3 space-y-1">
      <p id={id} className="text-xs font-medium text-gray-500">
        {label}
      </p>
      <p className="text-xl font-semibold text-gray-900">{value}</p>
      {children}
    </div>
  )
}

/** Cents as money, or `null` cents as an uncapped buyer's "No daily limit". */
function limitValue(cents: number | null): string {
  return cents === null ? 'No daily limit' : formatCents(cents)
}

/**
 * How much the admin can still spend today and what the Company has bought
 * lately. Limits are set per member, so the two limit figures are the admin's
 * own; the purchases are Company-wide. Each figure reads "Unavailable" alone.
 */
export default function SpendingSummary({ spendCap, last30, membershipId }: Props) {
  return (
    <section
      aria-label="Spending"
      className="grid grid-cols-1 sm:grid-cols-3 bg-white border border-gray-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-gray-100"
    >
      <Figure
        label="Your daily limit"
        value={spendCap ? limitValue(spendCap.cap_cents) : 'Unavailable'}
      >
        <Link href={`/company/members/${encodeURIComponent(membershipId)}`} className={LINK}>
          Change your limit
        </Link>
      </Figure>
      <Figure
        label="Remaining today"
        value={spendCap ? limitValue(spendCap.remaining_cents) : 'Unavailable'}
      >
        {spendCap && spendCap.remaining_cents !== null && (
          <p className={NOTE}>
            {`Resets at ${formatResetTime(spendCap)} (${spendCap.spend_window_timezone})`}
          </p>
        )}
      </Figure>
      <Figure
        label="Purchased, last 30 days"
        value={last30 ? formatCents(last30.spendCents) : 'Unavailable'}
      >
        {last30 && (
          <p className={NOTE}>
            {last30.purchaseCount} {last30.purchaseCount === 1 ? 'purchase' : 'purchases'}
          </p>
        )}
        <Link href="/company/purchases" className={LINK}>
          See Company purchases
        </Link>
      </Figure>
    </section>
  )
}
