import type { LabourDailyRate } from './types'

export const DEFAULT_DAILY_RATE = 450
export function validRateDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2000-01-01' || value > '2200-12-31') return false
  const stamp = Date.parse(`${value}T12:00:00Z`)
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value
}

/** Annual backups and older fixtures represent a change on January 1. */
export const rateEffectiveFrom = (rate: LabourDailyRate) => rate.effective_from ?? `${rate.rate_year}-01-01`

/** Pay is weekly: apply the rate in force on the saved Wednesday payment date. */
export function dailyRateOn(rates: readonly LabourDailyRate[], paymentDate: string): number {
  const applicable = rates.filter(rate => validRateDate(rateEffectiveFrom(rate)) && rateEffectiveFrom(rate) <= paymentDate)
    .sort((a, b) => rateEffectiveFrom(b).localeCompare(rateEffectiveFrom(a)))
  const value = Number(applicable[0]?.daily_rate ?? DEFAULT_DAILY_RATE)
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_DAILY_RATE
}

export function dailyRateHistory(rates: readonly LabourDailyRate[]) {
  return [...rates].sort((a, b) => rateEffectiveFrom(a).localeCompare(rateEffectiveFrom(b))).map((rate, index, ordered) => {
    const next = ordered[index + 1]
    const end = next ? new Date(`${rateEffectiveFrom(next)}T12:00:00Z`) : null
    end?.setUTCDate(end.getUTCDate() - 1)
    return { ...rate, effective_from: rateEffectiveFrom(rate), effective_until: end?.toISOString().slice(0, 10) ?? null }
  })
}
