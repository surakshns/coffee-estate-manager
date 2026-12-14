import { describe, expect, it } from 'vitest'
import { cropLabel, cropPayload, cropStock, cropWeightKg, saleAmount, type CropDraft } from './cropRecords'
import { productionMetrics } from './calculations'
import { dashboardActivity } from './dashboardData'
import type { EstateData, ProductionRecord, Sale } from './types'

const emptyEstateData: EstateData = { workers: [], weeklyPayments: [], workerLoans: [], labourRates: [], categories: [], expenses: [], prices: [], monthlyGuideEntries: [], production: [], sales: [], documents: [] }
const draft: CropDraft = { production_year: '2026', crop: 'COFFEE', coffee_variety: 'ROBUSTA', coffee_form: 'CHERRY', quantity: '10', quantity_unit: 'bag', bag_weight_kg: '50', unit_price: '2500', price_unit: 'bag', harvest_date: '2026-12-01', sale_date: '2026-12-15', buyer: 'Buyer', notes: 'First lot' }
const sale = (patch: Partial<Sale> = {}): Sale => ({ id: 'sale', production_year: 2026, sale_date: '2026-12-15', buyer: 'Buyer', crop: 'COFFEE', coffee_variety: 'ROBUSTA', coffee_form: 'CHERRY', quantity: 4, quantity_unit: 'bag', bag_weight_kg: 50, unit_price: 2500, price_unit: 'bag', bags_sold: 4, selling_price_per_bag: 2500, ...patch })
const harvest = (patch: Partial<ProductionRecord> = {}): ProductionRecord => ({ id: 'harvest', production_year: 2026, crop: 'COFFEE', coffee_variety: 'ROBUSTA', coffee_form: 'CHERRY', quantity: 10, quantity_unit: 'bag', bags_produced: 10, bag_weight_kg: 50, notes: null, ...patch })

describe('crop quantities, prices and stock', () => {
  it('calculates bag, kg and tonne sales using their declared price unit', () => {
    expect(saleAmount(sale())).toBe(10000)
    expect(saleAmount(sale({ quantity: 1e22 }))).toBeNaN()
    expect(saleAmount(sale({ crop: 'ARECANUT', quantity: 10.075, quantity_unit: 'kg', price_unit: 'kg', unit_price: 1 }))).toBe(10.08)
    expect(saleAmount(sale({ unit_price: 200, price_unit: 'kg' }))).toBe(40000)
    expect(saleAmount(sale({ crop: 'PEPPER', quantity: 1.25, quantity_unit: 'tonne', price_unit: 'kg', unit_price: 700, bag_weight_kg: null }))).toBe(875000)
    expect(saleAmount(sale({ crop: 'PEPPER', quantity: 1250, quantity_unit: 'kg', price_unit: 'tonne', unit_price: 700000, bag_weight_kg: null }))).toBe(875000)
    expect(saleAmount(sale({ crop: 'ARECANUT', quantity: 123.456, quantity_unit: 'kg', price_unit: 'kg', unit_price: 350.25, bag_weight_kg: null }))).toBe(43240.46)
  })
  it('keeps legacy prices exact without inventing variety, form or sale bag weight', () => {
    const old: Sale = { id: 'old', production_year: 2026, sale_date: '2026-12-15', buyer: 'Buyer', bags_sold: 5, selling_price_per_bag: 1000 }
    expect(saleAmount(old)).toBe(5000)
    expect(cropWeightKg(old)).toBeNull()
    expect(cropLabel(old)).toBe('Coffee · variety not recorded · form not recorded')
    expect(cropStock([harvest({ coffee_variety: null, coffee_form: null })], [old], 2026)[0].remainingKg).toBeNull()
  })
  it('does not offset one product against another and uses bag weights rather than raw bag counts', () => {
    const products = cropStock([harvest(), harvest({ id: 'parchment', coffee_form: 'PARCHMENT', quantity: 1, bags_produced: 1, bag_weight_kg: 60 })], [sale({ quantity: 5, bags_sold: 5, bag_weight_kg: 60 }), sale({ id: 'arabica', coffee_variety: 'ARABICA', quantity: 1, bags_sold: 1 })], 2026)
    expect(products.find(item => item.label.includes('Robusta · Cherry'))?.remainingKg).toBe(200)
    expect(products.find(item => item.label.includes('Robusta · Parchment'))?.remainingKg).toBe(60)
    expect(products.find(item => item.label.includes('Arabica'))?.remainingKg).toBe(-50)
  })
  it('validates new crop fields while preserving unclassified legacy edits', () => {
    expect(cropPayload(draft, false)).toMatchObject({ crop: 'COFFEE', coffee_variety: 'ROBUSTA', coffee_form: 'CHERRY', quantity: 10, bags_produced: 10, bag_weight_kg: 50 })
    expect(cropPayload({ ...draft, crop: 'PEPPER', coffee_variety: '', coffee_form: '', bag_weight_kg: '', quantity: '1.125', quantity_unit: 'tonne', price_unit: 'kg' }, true)).toMatchObject({ quantity: 1.125, quantity_unit: 'tonne', unit_price: 2500, bags_sold: null, bag_weight_kg: null, coffee_variety: null, coffee_form: null })
    for (const patch of [{ coffee_variety: '' }, { coffee_form: '' }, { quantity: 'NaN' }, { quantity: '1.234' }, { unit_price: '-1' }, { sale_date: '2026-02-30' }, { bag_weight_kg: '' }]) expect(() => cropPayload({ ...draft, ...patch }, true)).toThrow()
    expect(() => cropPayload({ ...draft, crop: 'ARECANUT', coffee_variety: '', coffee_form: '', bag_weight_kg: '', quantity_unit: 'tonne', price_unit: 'kg' }, true)).toThrow('quantity unit')
    expect(cropPayload({ ...draft, coffee_variety: '', coffee_form: '', bag_weight_kg: '' }, true, true)).toMatchObject({ coffee_variety: null, coffee_form: null, bag_weight_kg: null })
  })
  it('includes all crop revenue in dashboard and yearly totals without counting pepper as coffee bags', () => {
    const sales = [sale(), sale({ id: 'pepper', crop: 'PEPPER', coffee_variety: null, coffee_form: null, quantity: 1, quantity_unit: 'tonne', price_unit: 'kg', unit_price: 700, bags_sold: null, selling_price_per_bag: null, bag_weight_kg: null })]
    const production = [harvest(), harvest({ id: 'pepper', crop: 'PEPPER', coffee_variety: null, coffee_form: null, quantity: 2, quantity_unit: 'tonne', bags_produced: null, bag_weight_kg: null })]
    const metrics = productionMetrics(production, sales, [], [], 2026)
    expect(metrics.bagsProduced).toBe(10); expect(metrics.bagsSold).toBe(4)
    expect(metrics.weightKg).toBe(2500); expect(metrics.revenue).toBe(710000)
    expect(metrics.averageSellingPrice).toBe(2500)
    expect(dashboardActivity({ ...emptyEstateData, production, sales }, 2026).sales).toBe(710000)
  })
})
