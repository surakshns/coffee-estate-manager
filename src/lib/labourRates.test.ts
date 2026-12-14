import { describe, expect, it } from 'vitest'
import { dailyRateHistory, dailyRateOn, rateEffectiveFrom, validRateDate } from './labourRates'
import type { LabourDailyRate } from './types'

const rates: LabourDailyRate[] = [
  { id: 'new', rate_year: 2026, effective_from: '2026-06-01', daily_rate: 600 },
  { id: 'old', rate_year: 2026, effective_from: '2026-01-01', daily_rate: 500 },
  { id: 'future', rate_year: 2028, effective_from: '2028-03-15', daily_rate: 700 },
]
describe('effective daily pay rates', () => {
  it('keeps earlier weeks at the old rate and starts the changed rate at its effective date', () => {
    expect(dailyRateOn(rates, '2026-05-27')).toBe(500)
    expect(dailyRateOn(rates, '2026-06-01')).toBe(600)
    expect(dailyRateOn(rates, '2026-06-03')).toBe(600)
    expect(dailyRateOn(rates, '2026-01-07')).toBe(500)
    expect(rates.map(rate => rate.daily_rate)).toEqual([600, 500, 700])
  })
  it('carries rates through year boundaries until the next change rather than resetting each January', () => {
    expect(dailyRateOn(rates, '2027-01-06')).toBe(600)
    expect(dailyRateOn(rates, '2028-03-08')).toBe(600)
    expect(dailyRateOn(rates, '2028-03-15')).toBe(700)
    expect(dailyRateOn(rates, '2029-01-03')).toBe(700)
  })
  it('keeps the fallback before the first change and maps legacy annual entries to January 1', () => {
    const legacy = { id: 'legacy', rate_year: 2025, daily_rate: 475 }
    expect(rateEffectiveFrom(legacy)).toBe('2025-01-01')
    expect(dailyRateOn([legacy, ...rates], '2024-12-25')).toBe(450)
    expect(dailyRateOn([legacy, ...rates], '2025-12-31')).toBe(475)
    expect(dailyRateOn([legacy], '2027-01-06')).toBe(475)
  })
  it('derives each historical end as the day before the next effective date', () => {
    expect(dailyRateHistory(rates).map(({ effective_from, effective_until }) => [effective_from, effective_until])).toEqual([
      ['2026-01-01', '2026-05-31'], ['2026-06-01', '2028-03-14'], ['2028-03-15', null],
    ])
  })
  it('validates real dates and the supported year range', () => {
    for (const date of ['', '2026-02-30', '2026-6-1', '1999-12-31', '2201-01-01']) expect(validRateDate(date)).toBe(false)
    expect(validRateDate('2028-02-29')).toBe(true)
  })
})
