import { describe, it, expect } from 'vitest'
import { countLabel, isComplete } from './use-result-pages'

describe('countLabel', () => {
  it('says there may be more while pages are left unread', () => {
    expect(countLabel(240, { name: 'partial' })).toBe('240+ articles so far')
  })

  it('says the count is still growing while pages are read', () => {
    expect(countLabel(1000, { name: 'reading' })).toBe('1,000+ articles so far')
    expect(countLabel(1000, { name: 'reading', waitSeconds: 3 })).toBe('1,000+ articles so far')
  })

  it('gives the exact count once every page is read', () => {
    expect(countLabel(5214, { name: 'done' })).toBe('5,214 articles')
    expect(countLabel(1, { name: 'done' })).toBe('1 article')
    expect(countLabel(0, { name: 'done' })).toBe('0 articles')
  })

  it('stops at the most an export can hold', () => {
    expect(countLabel(10_400, { name: 'capped' })).toBe('10,000+ articles')
  })

  it('says how many match at least when reading stopped short of the end', () => {
    // A URL filter can leave fewer than 10,000 matching among what was read.
    expect(countLabel(2500, { name: 'capped' })).toBe('2,500+ articles so far')
  })

  it('keeps "so far" when reading failed', () => {
    expect(countLabel(3000, { name: 'failed' })).toBe('3,000+ articles so far')
  })
})

describe('isComplete', () => {
  it('is true only where the count reads without "so far"', () => {
    expect(isComplete(5214, { name: 'done' })).toBe(true)
    expect(isComplete(10_400, { name: 'capped' })).toBe(true)
    expect(isComplete(2500, { name: 'capped' })).toBe(false)
    expect(isComplete(240, { name: 'partial' })).toBe(false)
    expect(isComplete(240, { name: 'reading' })).toBe(false)
  })
})
