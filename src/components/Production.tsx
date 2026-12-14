import { useMemo, useRef, useState, type FormEvent } from 'react'
import { money, productionMetrics } from '../lib/calculations'
import { estateToday } from '../lib/estateDates'
import { errorMessage } from '../lib/errors'
import { supabase } from '../lib/supabase'
import type { CropQuantityUnit, EstateData, HarvestCrop, ProductionRecord, Sale } from '../lib/types'
import { COFFEE_FORMS, COFFEE_VARIETIES, HARVEST_CROPS, cropLabel, cropOf, cropPayload, cropPrice, cropQuantity, cropStock, cropWeightKg, priceUnitOf, quantityLabel, saleAmount, unitOf, type CropDraft } from '../lib/cropRecords'
import { ConfirmDialog } from './ConfirmDialog'
import { EmptyState, Notice, PageHeading, RecordActions, SearchField, Sheet, ViewTabs, displayDate } from './Workspace'

const blank = (year: number): CropDraft => ({ production_year: String(year), crop: 'COFFEE', coffee_variety: '', coffee_form: '', quantity: '', quantity_unit: 'bag', bag_weight_kg: '50', unit_price: '', price_unit: 'bag', harvest_date: estateToday(), sale_date: estateToday(), buyer: '', notes: '' })
const kg = (value: number | null) => value === null ? 'Weight not recorded' : `${value.toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg`
type View = 'harvest' | 'sales' | 'results'

export function Production({ data, year, refresh }: { data: EstateData; year: number; refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState(() => blank(year))
  const [editing, setEditing] = useState<ProductionRecord | Sale | null>(null)
  const [removing, setRemoving] = useState<{ table: 'production_records' | 'sales'; id: string } | null>(null)
  const [message, setMessage] = useState(''), [error, setError] = useState(''), [saving, setSaving] = useState(false), [recordError, setRecordError] = useState('')
  const writing = useRef(false)
  const [editor, setEditor] = useState<'harvest' | 'sales' | null>(null), [view, setView] = useState<View>('harvest'), [search, setSearch] = useState(''), [allYears, setAllYears] = useState(false)
  const metrics = useMemo(() => productionMetrics(data.production, data.sales, data.expenses, data.weeklyPayments, year), [data.production, data.sales, data.expenses, data.weeklyPayments, year])
  const stock = useMemo(() => cropStock(data.production, data.sales, year), [data.production, data.sales, year])
  const harvests = data.production.filter(item => (allYears || item.production_year === year) && `${cropLabel(item)} ${item.production_year} ${item.harvest_date ?? ''} ${item.notes ?? ''}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => b.production_year - a.production_year || (b.harvest_date ?? '').localeCompare(a.harvest_date ?? ''))
  const sales = data.sales.filter(item => (allYears || item.production_year === year) && `${cropLabel(item)} ${item.buyer} ${item.sale_date} ${item.production_year} ${item.notes ?? ''}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => b.sale_date.localeCompare(a.sale_date))
  const change = (key: keyof CropDraft, value: string) => setDraft(current => ({ ...current, [key]: value }))
  const setCrop = (crop: HarvestCrop) => setDraft(current => ({ ...current, crop, coffee_variety: '', coffee_form: '', quantity: '', unit_price: '', quantity_unit: crop === 'COFFEE' ? 'bag' : 'kg', price_unit: crop === 'COFFEE' ? 'bag' : 'kg', bag_weight_kg: crop === 'COFFEE' ? '50' : '' }))

  async function save(event: FormEvent) {
    event.preventDefault()
    if (writing.current) return
    writing.current = true; setSaving(true); setError('')
    try {
      const payload: Record<string, unknown> = cropPayload(draft, editor === 'sales', Boolean(editing))
      const table = editor === 'sales' ? 'sales' : 'production_records'
      const { error } = await (editing ? supabase.from(table).update(payload).eq('id', editing.id) : supabase.from(table).insert(payload))
      if (error) throw error
      setMessage(editor === 'sales' ? 'Sale saved.' : 'Harvest saved.'); setView(editor === 'sales' ? 'sales' : 'harvest')
      setEditor(null); setEditing(null); setDraft(blank(year)); await refresh()
    } catch (cause) { setError(errorMessage(cause, 'Could not save this record. Please try again.')) }
    finally { writing.current = false; setSaving(false) }
  }
  async function deleteRecord() {
    if (!removing || writing.current) return
    const record = removing; setRemoving(null); writing.current = true; setRecordError(''); setMessage('')
    try {
      const { error } = await supabase.from(record.table).delete().eq('id', record.id)
      if (error) throw error
      setMessage('Record deleted.'); await refresh()
    } catch (cause) { setRecordError(errorMessage(cause, 'Could not delete this record.')) }
    finally { writing.current = false }
  }
  function edit(item: ProductionRecord | Sale) {
    const sale = 'sale_date' in item
    setEditing(item); setError(''); setEditor(sale ? 'sales' : 'harvest')
    setDraft({ ...blank(item.production_year), crop: cropOf(item), coffee_variety: item.coffee_variety ?? '', coffee_form: item.coffee_form ?? '', quantity: String(cropQuantity(item)), quantity_unit: unitOf(item), bag_weight_kg: item.bag_weight_kg == null ? '' : String(item.bag_weight_kg), notes: item.notes ?? '',
      ...(sale ? { sale_date: item.sale_date, buyer: item.buyer, unit_price: String(cropPrice(item)), price_unit: priceUnitOf(item) } : { harvest_date: item.harvest_date ?? '' }) })
  }
  function addRecord() { setError(''); setEditing(null); setDraft(blank(year)); setEditor(view === 'sales' ? 'sales' : 'harvest') }
  const isSale = editor === 'sales', coffee = draft.crop === 'COFFEE'
  const priceUnits: CropQuantityUnit[] = coffee ? ['bag', 'kg'] : draft.crop === 'PEPPER' ? ['kg', 'tonne'] : ['kg']
  const priceLabel = draft.price_unit === 'bag' ? 'bag' : draft.price_unit === 'tonne' ? 'tonne' : 'kg'
  const previewSale = { quantity: Number(draft.quantity), quantity_unit: draft.quantity_unit, unit_price: Number(draft.unit_price), price_unit: draft.price_unit, bag_weight_kg: draft.bag_weight_kg ? Number(draft.bag_weight_kg) : null } as Sale

  return <div className="page workspace-page">
    <PageHeading title="Harvest & sales" detail={`Production year ${year}`} action={view === 'sales' ? 'Add sale' : 'Add harvest'} onAction={addRecord} />
    <Notice>{message}</Notice><Notice error>{recordError}</Notice>
    <div className="harvest-metrics">{[['Coffee bags harvested', metrics.bagsProduced.toLocaleString('en-IN')], ['Coffee bags sold', metrics.bagsSold.toLocaleString('en-IN')], ['Harvest weight', kg(metrics.weightKg)], ['Crop sales', money(metrics.revenue)]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    {stock.filter(item => item.remainingKg !== null && item.remainingKg < 0).map(item => <Notice key={item.key} error>{item.label}: sales exceed recorded harvest by {kg(Math.abs(item.remainingKg!))}. Check the production year and missing harvest records.</Notice>)}
    <ViewTabs<View> label="Harvest views" value={view} onChange={value => { setView(value); setSearch('') }} items={[{ value: 'harvest', label: 'Harvest' }, { value: 'sales', label: 'Sales' }, { value: 'results', label: 'Results' }]} />
    {view !== 'results' && <><section className="workspace-filters" aria-label="Harvest filters"><div className="filter-row"><SearchField label={view === 'sales' ? 'Search sales' : 'Search harvest'} placeholder="Search crop, variety, notes or year" value={search} onChange={setSearch} /><select className="field filter-select" aria-label="Record years" value={allYears ? 'all' : 'selected'} onChange={event => setAllYears(event.target.value === 'all')}><option value="selected">{year} production year</option><option value="all">All production years</option></select></div></section><div className="results-toolbar"><p>{view === 'harvest' ? harvests.length : sales.length} records · {allYears ? 'All production years' : year}</p></div></>}
    {view === 'harvest' && <section aria-label="Harvest records">{harvests.length ? harvests.map(item => <article key={item.id} className="harvest-record"><div><h3>{cropLabel(item)}</h3><p>{quantityLabel(item)} harvested · {item.production_year} harvest{item.harvest_date ? ` · ${displayDate(item.harvest_date)}` : ''}</p><p>{unitOf(item) === 'bag' ? `${item.bag_weight_kg} kg per bag · ` : ''}{kg(cropWeightKg(item))} total</p>{item.notes && <p>{item.notes}</p>}</div><RecordActions name={`${item.production_year} harvest`} onEdit={() => edit(item)} onDelete={() => setRemoving({ table: 'production_records', id: item.id })} /></article>) : <EmptyState title="No harvest records in this view" action="Add harvest" onAction={addRecord} />}</section>}
    {view === 'sales' && <section aria-label="Sales records">{sales.length ? sales.map(item => <article key={item.id} className="harvest-record"><div><h3>{cropLabel(item)}</h3><p>{item.buyer || 'Unnamed buyer'} · {displayDate(item.sale_date)} · {item.production_year} harvest</p><p>{quantityLabel(item)} sold · {money(cropPrice(item))} per {priceUnitOf(item) === 'bag' ? 'bag' : priceUnitOf(item) === 'tonne' ? 'tonne' : 'kg'}</p>{item.bag_weight_kg != null && <p>{item.bag_weight_kg} kg per bag · {kg(cropWeightKg(item))} total</p>}{item.notes && <p>{item.notes}</p>}</div><strong className="record-amount">{money(saleAmount(item))}</strong><RecordActions name={`sale to ${item.buyer}`} onEdit={() => edit(item)} onDelete={() => setRemoving({ table: 'sales', id: item.id })} /></article>) : <EmptyState title="No sales in this view" action="Add sale" onAction={addRecord} />}</section>}
    {view === 'results' && <><section className="workspace-section"><h2>{year} stock by product</h2><p className="section-detail">Harvest and sales use the production year. Coffee varieties and forms are kept separate; cherry is not converted into parchment. Bag weights are required to compare stock in kg.</p>{stock.length ? stock.map(item => <article className="harvest-record" key={item.key}><div><h3>{item.label}</h3><p>Harvested: {kg(item.producedKg)} · Sold: {kg(item.soldKg)}</p><p>{item.remainingKg === null ? 'Remaining weight unavailable — add missing sale bag weights.' : `${item.remainingKg < 0 ? 'Stock shortfall' : 'Recorded stock remaining'}: ${kg(Math.abs(item.remainingKg))}`}</p></div><strong>{money(item.revenue)}</strong></article>) : <p>No harvest or sales recorded for this production year.</p>}</section><div className="breakdown-layout"><section className="workspace-section"><h2>{year} crop sales</h2><p className="section-detail">All crops assigned to this production year, across all sale dates.</p><dl className="detail-list"><div><dt>Crop sales revenue</dt><dd>{money(metrics.revenue)}</dd></div><div><dt>Total harvest weight</dt><dd>{kg(metrics.weightKg)}</dd></div></dl></section><section className="workspace-section"><h2>{year} recorded activity</h2><p className="section-detail">Sales and expenses dated in this calendar year, including sales of other crops.</p><dl className="detail-list">{[['Sales revenue', money(metrics.calendarRevenue)], ['Gross labour wages', money(metrics.labour)], ['Estate expenses', money(metrics.otherExpenses)], ['Total recorded spending', money(metrics.totalExpenses)], ['Recorded balance', money(metrics.recordedBalance)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p className="section-detail">The balance compares recorded sales and spending. It does not account for inventory valuation, unpaid invoices, depreciation or crop cost allocation.</p></section></div></>}
    <Sheet open={!!editor} title={`${editing ? 'Edit' : 'Add'} ${isSale ? 'sale' : 'harvest'}`} busy={saving} onClose={() => setEditor(null)}>
      <form className="workspace-form" onSubmit={save}><Notice error>{error}</Notice>
        <label className="label">Crop<select className="field" value={draft.crop} onChange={event => setCrop(event.target.value as HarvestCrop)}>{Object.entries(HARVEST_CROPS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {coffee && <div className="form-pair"><label className="label">Coffee variety<select className="field" value={draft.coffee_variety} onChange={event => change('coffee_variety', event.target.value)} required={!editing}><option value="">{editing ? 'Not recorded' : 'Choose variety'}</option>{Object.entries(COFFEE_VARIETIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="label">Coffee form<select className="field" value={draft.coffee_form} onChange={event => change('coffee_form', event.target.value)} required={!editing}><option value="">{editing ? 'Not recorded' : 'Choose form'}</option>{Object.entries(COFFEE_FORMS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>}
        <div className="form-pair"><label className="label">{coffee ? isSale ? 'Bags sold' : 'Bags produced' : isSale ? 'Quantity sold' : 'Quantity harvested'}<input className="field" type="number" inputMode="decimal" min={editing ? '0' : coffee ? '0.01' : '0.001'} step={coffee ? '0.01' : '0.001'} max="9999999999.99" value={draft.quantity} onChange={event => change('quantity', event.target.value)} required /></label>{coffee ? <label className="label">Bag weight (kg)<input className="field" type="number" inputMode="decimal" min="0.01" step="0.01" max="9999999999.99" value={draft.bag_weight_kg} onChange={event => change('bag_weight_kg', event.target.value)} required={!isSale || !editing || draft.price_unit !== 'bag'} /></label> : <label className="label">Quantity unit<select className="field" value={draft.quantity_unit} onChange={event => change('quantity_unit', event.target.value)}><option value="kg">kg</option>{draft.crop === 'PEPPER' && <option value="tonne">tonnes (1 tonne = 1,000 kg)</option>}</select></label>}</div>
        {isSale && <><label className="label">Buyer<input className="field" value={draft.buyer} onChange={event => change('buyer', event.target.value)} required /></label><div className="form-pair"><label className="label">Price unit<select className="field" value={draft.price_unit} onChange={event => change('price_unit', event.target.value)}>{priceUnits.map(unit => <option key={unit} value={unit}>per {unit === 'tonne' ? 'tonne' : unit}</option>)}</select></label><label className="label">Price per {priceLabel} (₹)<input className="field" type="number" min={editing ? '0' : '0.01'} step="0.01" max="9999999999.99" inputMode="decimal" value={draft.unit_price} onChange={event => change('unit_price', event.target.value)} required /></label></div><div className="expense-result-summary"><div><span>Sale total</span><strong>{money(saleAmount(previewSale))}</strong></div>{draft.quantity && <p>{quantityLabel(previewSale)} · {money(Number(draft.unit_price))} per {priceLabel}</p>}</div></>}
        <div className="form-pair"><label className="label">{isSale ? 'Sale date' : 'Harvest date'}<input className="field" type="date" value={isSale ? draft.sale_date : draft.harvest_date} onChange={event => change(isSale ? 'sale_date' : 'harvest_date', event.target.value)} required={isSale || !editing} /></label><label className="label">Production year<input className="field" type="number" min="2000" max="2200" inputMode="numeric" value={draft.production_year} onChange={event => change('production_year', event.target.value)} required /></label></div>
        <label className="label">Notes <span className="optional">(optional)</span><textarea className="field" rows={3} value={draft.notes} onChange={event => change('notes', event.target.value)} /></label>
        <div className="sheet-footer"><button className="button-secondary" type="button" disabled={saving} onClick={() => setEditor(null)}>Cancel</button><button className="button-primary" disabled={saving}>{saving ? 'Saving...' : isSale ? 'Save sale' : 'Save harvest'}</button></div>
      </form>
    </Sheet>
    <ConfirmDialog open={!!removing} title={`Delete ${removing?.table === 'sales' ? 'sale' : 'harvest'} record?`} onCancel={() => setRemoving(null)} onConfirm={() => void deleteRecord()}>This permanently removes this record and updates the reported stock and revenue.</ConfirmDialog>
  </div>
}
