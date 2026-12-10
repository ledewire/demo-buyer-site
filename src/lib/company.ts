import { cache } from 'react'
import { NotFoundError } from '@ledewire/node'
import type { CompanyMembership } from '@ledewire/node'
import { createPageClient } from './ledewire'

/**
 * Returns the signed-in buyer's Company membership, or null when they belong
 * to no Company. Memoised per request so the layout and page share one call. A Route
 * Handler passes `createBuyerClient`, whose client can refresh the session.
 */
export const getCompanyMembership = cache(
  async (createClient = createPageClient): Promise<CompanyMembership | null> => {
    try {
      const client = await createClient()
      return await client.company.membership.get()
    } catch (err) {
      if (err instanceof NotFoundError) return null
      throw err
    }
  },
)
