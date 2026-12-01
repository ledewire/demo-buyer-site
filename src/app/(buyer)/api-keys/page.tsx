import { requireAuth } from '@/lib/auth'
import { config } from '@/lib/config'
import { createBuyerClient } from '@/lib/ledewire'
import { toMcpKeyRow } from '@/lib/mcp-keys'
import { renderFetchError } from '@/lib/page-errors'
import ApiKeysManager from './ApiKeysManager'
import McpKeyManager from './McpKeyManager'
import SpendCapControl from './SpendCapControl'
import PaymentKeyManager from '@/components/PaymentKeyManager'

async function loadApiKeys() {
  const client = await createBuyerClient()
  const [keys, mcpKeys, spendCap, paymentKeys] = await Promise.all([
    client.user.apiKeys.list(),
    client.user.mcpKeys.list(),
    client.user.spendCap.get(),
    client.user.paymentKeys.list(),
  ])
  return { keys, mcpKeys: mcpKeys.map(toMcpKeyRow), spendCap, paymentKeys }
}

export default async function ApiKeysPage() {
  await requireAuth()

  let data: Awaited<ReturnType<typeof loadApiKeys>>
  try {
    data = await loadApiKeys()
  } catch (err) {
    return renderFetchError(err)
  }
  const { keys, mcpKeys, spendCap, paymentKeys } = data

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">API Keys</h1>
        <p className="mt-1 text-sm text-gray-500">
          Keys let your agents act for you without your username and password. Each key is
          independently revocable.
        </p>
      </div>
      <SpendCapControl initialSpendCap={spendCap} />
      <section aria-labelledby="api-keys-heading" className="space-y-3">
        <div>
          <h2 id="api-keys-heading" className="text-lg font-semibold text-gray-800">
            API keys
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            For the REST API and the SDK: an agent logs in with one as you.
          </p>
        </div>
        <ApiKeysManager initialKeys={keys} />
      </section>
      <McpKeyManager initialKeys={mcpKeys} mcpEndpoint={`${config.ledewireBaseUrl}/v1/mcp`} />
      <PaymentKeyManager variant="buyer" apiPath="/api/payment-keys" initialKeys={paymentKeys} />
    </div>
  )
}
