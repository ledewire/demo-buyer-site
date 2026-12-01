/**
 * Shared mock for createBuyerClient().
 *
 * Usage in test files:
 *   vi.mock('@/lib/ledewire', () => import('@/__mocks__/ledewire-client'))
 */
import { createMockClient } from '@ledewire/node/testing'
import { vi } from 'vitest'

const mockClient = vi.mocked(createMockClient(vi.fn), true)

export const mockAuth = mockClient.auth
export const mockWallet = mockClient.wallet
export const mockPurchases = mockClient.purchases
export const mockUserApiKeys = mockClient.user.apiKeys
export const mockUserMcpKeys = mockClient.user.mcpKeys
export const mockUserPaymentKeys = mockClient.user.paymentKeys
export const mockUserSpendCap = mockClient.user.spendCap
export const mockCompany = mockClient.company
export const mockPublications = mockClient.publications
export const mockTopics = mockClient.topics
export const mockAcquisitions = mockClient.acquisitions
export const mockContent = mockClient.content

export const createBuyerClient = vi.fn().mockResolvedValue(mockClient)
