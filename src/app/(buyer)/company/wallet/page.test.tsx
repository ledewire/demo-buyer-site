import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT')
  }),
}))
vi.mock('@/lib/auth', () => ({ requireAuth: vi.fn() }))
vi.mock('@/lib/company', () => ({ getCompanyMembership: vi.fn() }))
vi.mock('@/lib/ledewire', () => import('@/__mocks__/ledewire-client'))

import CompanyWalletPage from './page'
import { AuthError, LedewireError } from '@ledewire/node'
import type { CompanyMembership, CompanyWallet, UserSpendCap } from '@ledewire/node'
import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { getCompanyMembership } from '@/lib/company'
import { mockCompany, mockUserSpendCap } from '@/__mocks__/ledewire-client'

const adminMembership: CompanyMembership = {
  id: 'mem-1',
  company_id: 'co-1',
  company_name: 'Acme',
  role: 'admin',
  joined_at: '2026-01-01T00:00:00Z',
}

const companyWallet: CompanyWallet = {
  balance_cents: 123456,
  held_cents: 0,
  pending_top_up_cents: 0,
  currency: 'usd',
  company_name: 'Acme',
}

const spendCap: UserSpendCap = {
  cap_cents: 5000,
  spend_window_timezone: 'America/New_York',
  spent_cents: 1250,
  remaining_cents: 3750,
  resets_at: '2026-01-10T05:00:00Z',
  bulk_exempt: false,
  company_name: 'Acme',
}

function spendRow(id: string, spendCents: number) {
  return {
    member: { id, user_id: `u-${id}`, name: id, kind: 'human', left_at: null },
    spend_cents: spendCents,
  }
}

function purchasePage(total: number) {
  return {
    data: [],
    pagination: {
      current_page: 1,
      per_page: 1,
      total,
      total_pages: total,
      next_page: null,
      prev_page: null,
    },
  }
}

/** The figure labelled `label` in the spending summary. */
function figure(label: string) {
  return screen.getByRole('group', { name: label })
}

async function renderPage() {
  return render(await CompanyWalletPage())
}

describe('CompanyWalletPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getCompanyMembership).mockResolvedValue(adminMembership)
    mockCompany.wallet.listPendingTopUps.mockResolvedValue({ data: [] } as never)
    mockCompany.wallet.get.mockResolvedValue(companyWallet)
    mockUserSpendCap.get.mockResolvedValue(spendCap)
    mockCompany.spend.list.mockResolvedValue({
      data: [spendRow('mem-1', 4500), spendRow('mem-2', 1500)],
    } as never)
    mockCompany.purchases.list.mockResolvedValue(purchasePage(41) as never)
  })

  function expectNoSummaryReads() {
    expect(mockUserSpendCap.get).not.toHaveBeenCalled()
    expect(mockCompany.spend.list).not.toHaveBeenCalled()
    expect(mockCompany.purchases.list).not.toHaveBeenCalled()
  }

  it('points a buyer in no Company to joining one', async () => {
    vi.mocked(getCompanyMembership).mockResolvedValue(null)
    await renderPage()
    expect(screen.getByRole('link', { name: 'Join a Company' })).toHaveAttribute('href', '/join')
    expect(screen.queryByRole('button', { name: 'Add funds' })).not.toBeInTheDocument()
    expect(mockCompany.wallet.listPendingTopUps).not.toHaveBeenCalled()
    expect(mockCompany.wallet.get).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Company balance' })).not.toBeInTheDocument()
    expectNoSummaryReads()
  })

  it('tells a non-admin member that only admins can manage the Company wallet', async () => {
    vi.mocked(getCompanyMembership).mockResolvedValue({ ...adminMembership, role: 'member' })
    await renderPage()
    expect(
      screen.getByText('Only Company admins can manage the Company wallet.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add funds' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Company' })).not.toBeInTheDocument()
    expect(mockCompany.wallet.listPendingTopUps).not.toHaveBeenCalled()
    expect(mockCompany.wallet.get).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Company balance' })).not.toBeInTheDocument()
    expectNoSummaryReads()
  })

  it('requires a signed-in buyer', async () => {
    await renderPage()
    expect(requireAuth).toHaveBeenCalled()
  })

  it('redirects to login when the session has expired', async () => {
    vi.mocked(getCompanyMembership).mockRejectedValue(new AuthError('expired'))
    await expect(CompanyWalletPage()).rejects.toThrow('NEXT_REDIRECT')
    expect(redirect).toHaveBeenCalledWith('/login')
  })

  it('shows the API error inline', async () => {
    mockCompany.wallet.listPendingTopUps.mockRejectedValue(
      new LedewireError('service unavailable', 503),
    )
    await renderPage()
    expect(screen.getByText('API error: service unavailable')).toBeInTheDocument()
  })

  it('shows the Company tabs with Wallet current', async () => {
    await renderPage()
    const tabs = screen.getByRole('navigation', { name: 'Company' })
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['People', 'Machines', 'Purchases', 'Wallet'])
    const wallet = within(tabs).getByRole('link', { name: 'Wallet' })
    expect(wallet).toHaveAttribute('href', '/company/wallet')
    expect(wallet).toHaveAttribute('aria-current', 'page')
  })

  it("lets an admin add funds and see the Company's pending top-ups", async () => {
    mockCompany.wallet.listPendingTopUps.mockResolvedValue({
      data: [
        {
          id: 'tu-1',
          session_id: 'cs_1',
          amount_cents: 50000,
          status: 'processing',
          created_at: '2026-10-01T00:00:00Z',
          expected_debit_date: '2026-10-05',
        },
      ],
    } as never)
    await renderPage()
    expect(screen.getByRole('heading', { name: 'Company Wallet' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add funds' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pending top-ups' })).toBeInTheDocument()
    expect(screen.getByText('$500.00')).toBeInTheDocument()
    expect(screen.getByText('Processing')).toBeInTheDocument()
  })

  it('shows an admin the Company balance as the Available figure', async () => {
    await renderPage()
    const card = screen.getByRole('region', { name: 'Company balance' })
    expect(within(card).getByText('Available')).toBeInTheDocument()
    expect(within(card).getByText('$1234.56')).toBeInTheDocument()
  })

  it('shows the balance next to Add funds', async () => {
    await renderPage()
    const row = screen.getByRole('region', { name: 'Company balance' }).parentElement!
    expect(within(row).getByRole('button', { name: 'Add funds' })).toBeInTheDocument()
    expect(within(row).queryByRole('heading')).not.toBeInTheDocument()
  })

  it('shows money held for bulk exports when some is held', async () => {
    mockCompany.wallet.get.mockResolvedValue({ ...companyWallet, held_cents: 2500 })
    await renderPage()
    const card = screen.getByRole('region', { name: 'Company balance' })
    expect(within(card).getByText('$25.00 held for bulk exports in progress')).toBeInTheDocument()
  })

  it('shows no held line when nothing is held', async () => {
    await renderPage()
    const card = screen.getByRole('region', { name: 'Company balance' })
    expect(within(card).queryByText(/held for bulk exports/)).not.toBeInTheDocument()
  })

  it('points at the pending top-ups when money is on its way', async () => {
    mockCompany.wallet.get.mockResolvedValue({ ...companyWallet, pending_top_up_cents: 50000 })
    await renderPage()
    const card = screen.getByRole('region', { name: 'Company balance' })
    expect(
      within(card).getByText('$500.00 on its way — see Pending top-ups below'),
    ).toBeInTheDocument()
  })

  it('shows no on-its-way line when no top-up is pending', async () => {
    await renderPage()
    const card = screen.getByRole('region', { name: 'Company balance' })
    expect(within(card).queryByText(/on its way/)).not.toBeInTheDocument()
  })

  it('keeps Add funds and Pending top-ups when the balance cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockCompany.wallet.get.mockRejectedValue(new LedewireError('service unavailable', 503))
    await renderPage()
    expect(screen.getByText('Balance unavailable')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Company balance' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add funds' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pending top-ups' })).toBeInTheDocument()
    expect(within(figure('Your daily limit')).getByText('$50.00')).toBeInTheDocument()
    expect(within(figure('Purchased, last 30 days')).getByText('$60.00')).toBeInTheDocument()
  })

  it('still redirects to login when the balance read finds the session expired', async () => {
    mockCompany.wallet.get.mockRejectedValue(new AuthError('expired'))
    await expect(CompanyWalletPage()).rejects.toThrow('NEXT_REDIRECT')
    expect(redirect).toHaveBeenCalledWith('/login')
  })

  describe('spending summary', () => {
    it("shows the admin's own daily limit, linked to their member page", async () => {
      await renderPage()
      const limit = figure('Your daily limit')
      expect(within(limit).getByText('$50.00')).toBeInTheDocument()
      expect(within(limit).getByRole('link', { name: 'Change your limit' })).toHaveAttribute(
        'href',
        '/company/members/mem-1',
      )
    })

    it('shows a limit-less admin "No daily limit" rather than an amount', async () => {
      mockUserSpendCap.get.mockResolvedValue({
        ...spendCap,
        cap_cents: null,
        remaining_cents: null,
      })
      await renderPage()
      expect(within(figure('Your daily limit')).getByText('No daily limit')).toBeInTheDocument()
      expect(within(figure('Remaining today')).getByText('No daily limit')).toBeInTheDocument()
    })

    it('shows remaining_cents as the API gives it, with the time it resets', async () => {
      mockUserSpendCap.get.mockResolvedValue({ ...spendCap, remaining_cents: 1234 })
      await renderPage()
      const remaining = figure('Remaining today')
      expect(within(remaining).getByText('$12.34')).toBeInTheDocument()
      expect(
        within(remaining).getByText('Resets at 12:00 AM EST (America/New_York)'),
      ).toBeInTheDocument()
    })

    it("shows the Company's spend and purchase count over 30 days, linked to Company purchases", async () => {
      await renderPage()
      const purchased = figure('Purchased, last 30 days')
      expect(within(purchased).getByText('$60.00')).toBeInTheDocument()
      expect(within(purchased).getByText('41 purchases')).toBeInTheDocument()
      expect(
        within(purchased).getByRole('link', { name: 'See Company purchases' }),
      ).toHaveAttribute('href', '/company/purchases')
    })

    it('reads the spend cap once, and only the 30-day totals, in its timezone', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      // 02:00 UTC on 10 March is still 9 March in New York.
      vi.setSystemTime(new Date('2026-03-10T02:00:00Z'))
      try {
        await renderPage()
      } finally {
        vi.useRealTimers()
      }
      expect(mockUserSpendCap.get).toHaveBeenCalledTimes(1)
      expect(mockCompany.spend.list).toHaveBeenCalledTimes(1)
      expect(mockCompany.spend.list).toHaveBeenCalledWith({ from: '2026-02-08', to: '2026-03-09' })
      expect(mockCompany.purchases.list).toHaveBeenCalledTimes(1)
      expect(mockCompany.purchases.list).toHaveBeenCalledWith({
        from: '2026-02-08',
        to: '2026-03-09',
        per_page: 1,
      })
    })

    it('says the limits and purchases are unavailable when the spend cap cannot be read', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mockUserSpendCap.get.mockRejectedValue(new LedewireError('service unavailable', 503))
      await renderPage()
      for (const label of ['Your daily limit', 'Remaining today', 'Purchased, last 30 days']) {
        expect(within(figure(label)).getByText('Unavailable')).toBeInTheDocument()
      }
      expect(mockCompany.spend.list).not.toHaveBeenCalled()
      expect(
        within(screen.getByRole('region', { name: 'Company balance' })).getByText('$1234.56'),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Add funds' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Pending top-ups' })).toBeInTheDocument()
    })

    it('says only the purchases are unavailable when the 30-day totals cannot be read', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mockCompany.purchases.list.mockRejectedValue(new LedewireError('service unavailable', 503))
      await renderPage()
      expect(within(figure('Purchased, last 30 days')).getByText('Unavailable')).toBeInTheDocument()
      expect(within(figure('Your daily limit')).getByText('$50.00')).toBeInTheDocument()
      expect(within(figure('Remaining today')).getByText('$37.50')).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Company balance' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Add funds' })).toBeInTheDocument()
    })

    it('still redirects to login when the spend cap read finds the session expired', async () => {
      mockUserSpendCap.get.mockRejectedValue(new AuthError('expired'))
      await expect(CompanyWalletPage()).rejects.toThrow('NEXT_REDIRECT')
      expect(redirect).toHaveBeenCalledWith('/login')
    })

    it('still redirects to login when the 30-day totals read finds the session expired', async () => {
      mockCompany.spend.list.mockRejectedValue(new AuthError('expired'))
      await expect(CompanyWalletPage()).rejects.toThrow('NEXT_REDIRECT')
      expect(redirect).toHaveBeenCalledWith('/login')
    })
  })
})
