import { describe, it, expect } from 'vitest'
import { priceLabel, roughTotalMicros, sampleUrls } from './estimate'

const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://a.example/${i}`)

describe('sampleUrls', () => {
  it('takes every URL when there are 50 or fewer', () => {
    expect(sampleUrls(urls(3))).toEqual(urls(3))
    expect(sampleUrls(urls(50))).toHaveLength(50)
  })

  it('spreads 50 evenly across more, first to last', () => {
    const sample = sampleUrls(urls(1000))
    expect(sample).toHaveLength(50)
    expect(sample[0]).toBe('https://a.example/0')
    expect(sample[1]).toBe('https://a.example/20')
    expect(sample.at(-1)).toBe('https://a.example/980')
    expect(new Set(sample).size).toBe(50)
  })
})

describe('roughTotalMicros', () => {
  const estimate = { average_price_micros: 50_000, priced_count: 45, unpriced_count: 5 }

  it('multiplies the average by the count and the share of the sample that had a price', () => {
    // $0.05 × 1,000 × 45/50
    expect(roughTotalMicros(estimate, 1000)).toBe(45_000_000)
  })

  it('counts at most 10,000 articles, the most one quote can hold', () => {
    expect(roughTotalMicros(estimate, 25_000)).toBe(roughTotalMicros(estimate, 10_000))
  })
})

describe('priceLabel', () => {
  const priced = { average_price_micros: 52_000, priced_count: 50, unpriced_count: 0 }

  it('gives the average alone while the count is not final', () => {
    expect(priceLabel(priced, 240, false)).toEqual({
      price: 'about $0.05 per article (estimate)',
      warning: null,
    })
  })

  it('adds the rough total once the count is final', () => {
    expect(priceLabel(priced, 5214, true).price).toBe(
      'about $0.05 per article · about $271.13 in all (estimate)',
    )
  })

  it('warns when part of the sample has no price, and counts only the priced share', () => {
    const some = { ...priced, priced_count: 40, unpriced_count: 10 }
    expect(priceLabel(some, 1000, true)).toEqual({
      price: 'about $0.05 per article · about $41.60 in all (estimate)',
      warning: 'Some articles may not be available to buy.',
    })
  })

  it('says the price is unavailable when nothing in the sample has one, never $0.00', () => {
    const none = { average_price_micros: null, priced_count: 0, unpriced_count: 50 }
    expect(priceLabel(none, 1000, true)).toEqual({ price: 'Price unavailable', warning: null })
  })

  it('says the price is unavailable when the estimate failed', () => {
    expect(priceLabel(null, 1000, true)).toEqual({ price: 'Price unavailable', warning: null })
  })
})
