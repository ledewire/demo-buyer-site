/** Formats an integer cent amount as US dollars, e.g. 1234 → "$12.34". */
export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`
}

/**
 * Formats a micro-dollar amount (1/1,000,000 USD) as US dollars. Bulk quotes
 * price at micro precision; show four decimals so sub-cent totals stay visible.
 */
export function formatMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4)}`
}

/** Formats a micro-dollar amount as dollars and cents, e.g. 271128000 → "$271.13". */
export function formatMicrosAsDollars(micros: number): string {
  return (micros / 1_000_000).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

/** Formats a whole number with thousands separators, e.g. 10000 → "10,000". */
export function formatCount(n: number): string {
  return n.toLocaleString('en-US')
}

/** Formats an ISO timestamp as a locale date, or an em dash when absent. */
export function formatDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString() : '—'
}
