import { requireAuth } from '@/lib/auth'
import { createPageClient } from '@/lib/ledewire'
import { renderFetchError } from '@/lib/page-errors'
import { getCompanyMembership } from '@/lib/company'
import { getCompanyLast30Totals } from '@/lib/company-activity'
import { AuthError, LedewireError } from '@ledewire/node'
import CompanyTabs from '../CompanyTabs'
import NotInCompany from '../NotInCompany'
import CompanyBalance from './CompanyBalance'
import PendingTopUps from './PendingTopUps'
import SpendingSummary from './SpendingSummary'
import WalletFund from '../../wallet/WalletFund'

async function loadCompanyWallet() {
  const client = await createPageClient()
  const [wallet, topUps, spending] = await Promise.all([
    client.company.wallet.get().catch(nullOnApiError('Company wallet')),
    client.company.wallet.listPendingTopUps(),
    loadSpending(),
  ])
  return { wallet, topUps, ...spending }
}

/**
 * The admin's own spend cap, read once, and the Company's last 30 days in its
 * spend window timezone. Without the cap there is no timezone to count the 30
 * days in, so both read as unavailable.
 */
async function loadSpending() {
  const client = await createPageClient()
  const spendCap = await client.user.spendCap.get().catch(nullOnApiError('spend cap'))
  const last30 = spendCap
    ? await getCompanyLast30Totals(spendCap.spend_window_timezone).catch(
        nullOnApiError('30-day totals'),
      )
    : null
  return { spendCap, last30 }
}

/**
 * Where a Company admin sees the Company balance, funds the Company wallet and
 * follows top-ups until they settle.
 */
export default async function CompanyWalletPage() {
  await requireAuth()

  let membership: Awaited<ReturnType<typeof getCompanyMembership>>
  try {
    membership = await getCompanyMembership()
  } catch (err) {
    return renderFetchError(err)
  }
  if (!membership) {
    return <NotInCompany />
  }
  if (membership.role !== 'admin') {
    return (
      <p className="text-sm text-gray-500">Only Company admins can manage the Company wallet.</p>
    )
  }

  let data: Awaited<ReturnType<typeof loadCompanyWallet>>
  try {
    data = await loadCompanyWallet()
  } catch (err) {
    return renderFetchError(err)
  }
  const { wallet, topUps, spendCap, last30 } = data

  return (
    <div className="space-y-8">
      <CompanyTabs current="wallet" />
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Company Wallet</h1>
        <p className="mt-1 text-sm text-gray-500">
          Every member&apos;s purchases are paid from the {membership.company_name} wallet.
        </p>
      </div>
      <div className="bg-white rounded-lg border border-gray-200 p-6 flex flex-wrap gap-4 items-center justify-between">
        {wallet ? (
          <CompanyBalance wallet={wallet} />
        ) : (
          <p className="text-sm text-gray-500">Balance unavailable</p>
        )}
        <WalletFund target="company" />
      </div>
      <SpendingSummary spendCap={spendCap} last30={last30} membershipId={membership.id} />
      <div>
        <h2 className="text-lg font-semibold text-gray-800">Pending top-ups</h2>
        <p className="mt-1 mb-4 text-sm text-gray-500">
          Funds become spendable once a top-up settles — usually at once for a card, about four
          business days for a bank transfer.
        </p>
        <PendingTopUps topUps={topUps.data} />
      </div>
    </div>
  )
}

/**
 * The balance and the spending figures are read-only extras: when one fails,
 * it reads as unavailable and the admin can still add funds and follow
 * top-ups. An expired session still sends them to login.
 */
function nullOnApiError(what: string) {
  return (err: unknown): null => {
    if (err instanceof AuthError || !(err instanceof LedewireError)) throw err
    console.error(`[company/wallet] ${what} read failed`, err)
    return null
  }
}
