import type { CoffeeForm, CoffeeVariety, CropQuantityUnit, CropRecordDetails, HarvestCrop, ProductionRecord, Sale } from './types'

export const HARVEST_CROPS: Record<HarvestCrop, string> = { COFFEE: 'Coffee', PEPPER: 'Pepper', ARECANUT: 'Arecanut' }
export const COFFEE_VARIETIES: Record<CoffeeVariety, string> = { ROBUSTA: 'Robusta', ARABICA: 'Arabica' }
export const COFFEE_FORMS: Record<CoffeeForm, string> = { CHERRY: 'Cherry', PARCHMENT: 'Parchment' }
export const UNIT_LABELS: Record<CropQuantityUnit, string> = { bag: 'bags', kg: 'kg', tonne: 'tonnes' }
export const cropOf = (record: CropRecordDetails) => record.crop ?? 'COFFEE'
export const unitOf = (record: CropRecordDetails) => record.quantity_unit ?? 'bag'
export const cropQuantity = (record: ProductionRecord | Sale) => Number(record.quantity ?? ('bags_sold' in record ? record.bags_sold : record.bags_produced) ?? 0)
export const cropPrice = (sale: Sale) => Number(sale.unit_price ?? sale.selling_price_per_bag ?? 0)
export const priceUnitOf = (sale: Sale) => sale.price_unit ?? 'bag'
export const cropLabel = (record: CropRecordDetails) => cropOf(record) === 'COFFEE'
  ? `Coffee · ${record.coffee_variety ? COFFEE_VARIETIES[record.coffee_variety] : 'variety not recorded'} · ${record.coffee_form ? COFFEE_FORMS[record.coffee_form] : 'form not recorded'}`
  : HARVEST_CROPS[cropOf(record)]
export const quantityLabel = (record: ProductionRecord | Sale) => `${cropQuantity(record).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${UNIT_LABELS[unitOf(record)]}`

export function cropWeightKg(record: ProductionRecord | Sale): number | null {
  const unit = unitOf(record)
  if (unit === 'kg') return cropQuantity(record)
  if (unit === 'tonne') return cropQuantity(record) * 1000
  return record.bag_weight_kg != null && Number(record.bag_weight_kg) > 0 ? cropQuantity(record) * Number(record.bag_weight_kg) : null
}
export function saleAmount(sale: Sale): number {
  const quantity = cropQuantity(sale), price = cropPrice(sale), unit = priceUnitOf(sale)
  if (![quantity, price].every(value => Number.isFinite(value) && value >= 0 && value <= 9999999999.99)) return Number.NaN
  // Integer milli-units and paise match PostgreSQL decimal rounding exactly,
  // including half-paise totals and tonne/kg price conversions.
  const scaled = (value: number, decimals: number) => BigInt(value.toFixed(decimals).replace('.', ''))
  const factor = (value: CropQuantityUnit) => value === 'tonne' ? 100000n : value === 'kg' ? 100n : sale.bag_weight_kg != null && Number(sale.bag_weight_kg) > 0 && Number.isFinite(Number(sale.bag_weight_kg)) ? scaled(Number(sale.bag_weight_kg), 2) : null
  const sameUnit = unit === unitOf(sale), quantityFactor = sameUnit ? 1n : factor(unitOf(sale)), priceFactor = sameUnit ? 1n : factor(unit)
  if (quantityFactor === null || priceFactor === null || priceFactor <= 0n) return Number.NaN
  const numerator = scaled(quantity, 3) * scaled(price, 2) * quantityFactor, denominator = 1000n * priceFactor
  return Number((numerator * 2n + denominator) / (denominator * 2n)) / 100
}

/** Stock stays separate by crop, coffee variety and form. No processing conversion is inferred. */
export function cropStock(production: ProductionRecord[], sales: Sale[], year: number) {
  const groups = new Map<string, { label: string; harvests: ProductionRecord[]; sales: Sale[] }>()
  const group = (record: ProductionRecord | Sale) => {
    const key = `${cropOf(record)}:${record.coffee_variety ?? ''}:${record.coffee_form ?? ''}`
    if (!groups.has(key)) groups.set(key, { label: cropLabel(record), harvests: [], sales: [] })
    return groups.get(key)!
  }
  production.filter(record => record.production_year === year).forEach(record => group(record).harvests.push(record))
  sales.filter(record => record.production_year === year).forEach(record => group(record).sales.push(record))
  const weight = (rows: (ProductionRecord | Sale)[]) => rows.some(row => cropWeightKg(row) === null) ? null : rows.reduce((sum, row) => sum + cropWeightKg(row)!, 0)
  return [...groups.entries()].map(([key, item]) => {
    const producedKg = weight(item.harvests), soldKg = weight(item.sales)
    return { key, label: item.label, producedKg, soldKg, remainingKg: producedKg === null || soldKg === null ? null : Math.round((producedKg - soldKg) * 1000) / 1000, revenue: item.sales.reduce((sum, sale) => sum + saleAmount(sale), 0) }
  }).sort((a, b) => a.label.localeCompare(b.label))
}

export type CropDraft = {
  crop: HarvestCrop; coffee_variety: string; coffee_form: string; quantity: string; quantity_unit: CropQuantityUnit;
  bag_weight_kg: string; unit_price: string; price_unit: CropQuantityUnit; production_year: string;
  harvest_date: string; sale_date: string; buyer: string; notes: string
}
const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T12:00:00Z`)) && new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) === date
export function cropPayload(draft: CropDraft, sale: boolean, legacy = false) {
  const numeric = (raw: string, label: string, decimals: number, zero = false) => {
    const value = Number(raw)
    if (!new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`).test(raw) || !Number.isFinite(value) || value < (zero ? 0 : 10 ** -decimals) || value > 9999999999.99) throw new Error(`Enter a valid ${label}.`)
    return value
  }
  const production_year = numeric(draft.production_year, 'production year', 1)
  if (!Number.isInteger(production_year) || production_year < 2000 || production_year > 2200) throw new Error('Choose a production year between 2000 and 2200.')
  if (!Object.hasOwn(HARVEST_CROPS, draft.crop)) throw new Error('Choose a crop.')
  const coffee = draft.crop === 'COFFEE'
  if (!coffee && (draft.coffee_variety || draft.coffee_form || draft.bag_weight_kg)) throw new Error('Coffee variety, form and bag weight apply only to coffee.')
  if (coffee && ((!legacy || draft.coffee_variety) && !Object.hasOwn(COFFEE_VARIETIES, draft.coffee_variety) || (!legacy || draft.coffee_form) && !Object.hasOwn(COFFEE_FORMS, draft.coffee_form))) throw new Error('Choose the coffee variety and form.')
  if (coffee ? draft.quantity_unit !== 'bag' : draft.crop === 'PEPPER' ? !['kg', 'tonne'].includes(draft.quantity_unit) : draft.quantity_unit !== 'kg') throw new Error('Choose a quantity unit for this crop.')
  const quantity = numeric(draft.quantity, 'quantity', coffee ? 2 : 3, legacy)
  const bag_weight_kg = coffee && draft.bag_weight_kg ? numeric(draft.bag_weight_kg, 'bag weight', 2) : null
  if (coffee && bag_weight_kg === null && (!sale || !legacy || draft.price_unit !== 'bag')) throw new Error('Enter the bag weight in kg.')
  const common = { production_year, crop: draft.crop, coffee_variety: coffee ? draft.coffee_variety || null : null, coffee_form: coffee ? draft.coffee_form || null : null, quantity, quantity_unit: draft.quantity_unit, bag_weight_kg, notes: draft.notes.trim() || null }
  if (!sale) {
    if ((!legacy || draft.harvest_date) && !validDate(draft.harvest_date)) throw new Error('Enter a valid harvest date.')
    return { ...common, harvest_date: draft.harvest_date || null, bags_produced: coffee ? quantity : null }
  }
  if (!validDate(draft.sale_date)) throw new Error('Enter a valid sale date.')
  if (!draft.buyer.trim() && !legacy) throw new Error('Enter the buyer name.')
  if (coffee ? !['bag', 'kg'].includes(draft.price_unit) : draft.crop === 'PEPPER' ? !['kg', 'tonne'].includes(draft.price_unit) : draft.price_unit !== 'kg') throw new Error('Choose a price unit for this crop.')
  const unit_price = numeric(draft.unit_price, 'selling price', 2, legacy)
  const payload = { ...common, sale_date: draft.sale_date, buyer: draft.buyer.trim(), unit_price, price_unit: draft.price_unit, bags_sold: coffee ? quantity : null, selling_price_per_bag: draft.price_unit === 'bag' ? unit_price : null }
  const total = saleAmount(payload as Sale)
  if (!Number.isFinite(total) || total > 9999999999.99) throw new Error('The sale total must not exceed ₹9,99,99,99,999.99.')
  return payload
}
