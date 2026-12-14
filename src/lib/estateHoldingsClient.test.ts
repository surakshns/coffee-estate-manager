import { describe,expect,it,vi } from 'vitest'
vi.mock('./supabase',()=>({supabase:{}}))
import { loadEstateHolderStatus } from './estateHoldingsClient'
const identity={villageCode:'2301110038',surveyNumber:'72',surnoc:'*',hissaNumber:'4'}
const match={identity,matchedAcres:1.25,landCode:'synthetic-land',lastCheckedAt:'2026-10-07T03:00:00Z'}
const status={holderName:'Synthetic holder',configuredAt:'2026-10-07T02:00:00Z',matches:[match],surveysTotal:518,surveysChecked:4,recordsChecked:8,pending:600,unavailable:0,lastCheckedAt:match.lastCheckedAt}
describe('private holder status client',()=>{
  it('sends only the exact inclusion identity and preserves a manual reference with unknown acreage', async () => {
    const signal = new AbortController().signal
    const included = { ...match, matchedAcres: null, manuallyIncluded: true }
    const invoke = vi.fn().mockResolvedValue({ data: { ...status, matches: [{ ...included, ownerName: 'discard' }] }, error: null })
    expect(await loadEstateHolderStatus(signal, { mode: 'include', identity: { ...identity, villageCode: '2301110038' } }, invoke)).toEqual({ ...status, matches: [included] })
    expect(invoke).toHaveBeenCalledWith({ mode: 'include', identity }, signal)
  })
  it('strictly validates manual provenance for both active and removed matches', async () => {
    for (const manuallyIncluded of [null, 'true', 1, {}]) {
      for (const key of ['matches', 'excludedMatches']) {
        const invoke = vi.fn().mockResolvedValue({ data: { ...status, [key]: [{ ...match, manuallyIncluded }] }, error: null })
        await expect(loadEstateHolderStatus(new AbortController().signal, undefined, invoke)).rejects.toThrow('could not be verified')
      }
    }
    const data = { ...status, matches: [{ ...match, manuallyIncluded: false }] }
    expect(await loadEstateHolderStatus(new AbortController().signal, undefined, vi.fn().mockResolvedValue({ data, error: null }))).toEqual(data)
  })
  it('reports inclusion failure without exposing source or persistence details', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: null, error: new Error('private official owner rows') })
    await expect(loadEstateHolderStatus(new AbortController().signal, { mode: 'include', identity: { ...identity, villageCode: '2301110038' } }, invoke)).rejects.toThrow('survey could not be added')
  })
  it('retains and whitelists durable removed identities when no matching job remains', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: { ...status, matches: [], excludedMatches: [], excludedIdentities: [{ ...identity, userId: 'foreign', ownerName: 'discard' }] }, error: null })
    expect(await loadEstateHolderStatus(new AbortController().signal, undefined, invoke)).toEqual({ ...status, matches: [], excludedMatches: [], excludedIdentities: [identity] })
  })
  it('rejects malformed durable removed identities', async () => {
    for (const excludedIdentities of [null, {}, [null], ['invalid'], [{ ...identity, villageCode: 'foreign' }], [{ ...identity, surnoc: '' }], [{ ...identity, surveyNumber: 72 }], [{ ...identity, hissaNumber: '<script>' }], Array(10001).fill(identity)]) {
      const invoke = vi.fn().mockResolvedValue({ data: { ...status, excludedIdentities }, error: null })
      await expect(loadEstateHolderStatus(new AbortController().signal, undefined, invoke)).rejects.toThrow('could not be verified')
    }
  })
  it('sends exact exclusion and restore requests and whitelists removed references for undo', async () => {
    const signal = new AbortController().signal
    const data = { ...status, matches: [], excludedMatches: [{ ...match, ownerName: 'Discard private extra field', identity: { ...identity, userId: 'foreign' } }] }
    for (const mode of ['exclude', 'restore'] as const) {
      const invoke = vi.fn().mockResolvedValue({ data, error: null })
      expect(await loadEstateHolderStatus(signal, { mode, identity: { ...identity, villageCode: '2301110038' } }, invoke))
        .toEqual({ ...status, matches: [], excludedMatches: [match] })
      expect(invoke).toHaveBeenCalledWith({ mode, identity }, signal)
    }
  })
  it('rejects malformed removed references as strictly as active matches', async () => {
    for (const excludedMatches of [null, 'invalid', [{ ...match, matchedAcres: -1 }], [{ ...match, identity: { ...identity, villageCode: 'foreign' } }], [{ ...match, lastCheckedAt: 'invalid' }], Array(10001).fill(match)]) {
      const invoke = vi.fn().mockResolvedValue({ data: { ...status, excludedMatches }, error: null })
      await expect(loadEstateHolderStatus(new AbortController().signal, undefined, invoke)).rejects.toThrow('could not be verified')
    }
  })
  it('reports removal and restore failures without exposing raw server messages', async () => {
    for (const mode of ['exclude', 'restore'] as const) {
      const invoke = vi.fn().mockResolvedValue({ data: null, error: new Error('secret-owner-details') })
      await expect(loadEstateHolderStatus(new AbortController().signal, { mode, identity: { ...identity, villageCode: '2301110038' } }, invoke)).rejects.toThrow('survey could not be updated')
    }
  })
  it('preserves only validated account-private recorded aliases', async () => {
    const data = { ...status, holderAliases: ['Synthetic full recorded name'] }
    expect(await loadEstateHolderStatus(new AbortController().signal, undefined, vi.fn().mockResolvedValue({ data, error: null }))).toEqual(data)
    for (const holderAliases of [['<script>'], [null], Array(11).fill('Synthetic alias'), 'Not an array']) {
      await expect(loadEstateHolderStatus(new AbortController().signal, undefined, vi.fn().mockResolvedValue({ data: { ...status, holderAliases }, error: null }))).rejects.toThrow('could not be verified')
    }
  })
  it('preserves an unconfigured account and accepts only private matching references',async()=>{
    const signal=new AbortController().signal
    expect(await loadEstateHolderStatus(signal,undefined,vi.fn().mockResolvedValue({data:null,error:null}))).toBeNull()
    const invoke=vi.fn().mockResolvedValue({data:{...status,matches:[{...match,owners:['sensitive'],identity:{...identity,userId:'foreign'}}],otherEmail:'foreign'},error:null})
    expect(await loadEstateHolderStatus(signal,undefined,invoke)).toEqual(status)
    expect(invoke).toHaveBeenCalledWith({mode:'status'},signal)
  })
  it('rejects malformed totals, foreign villages and source references',async()=>{
    const signal=new AbortController().signal
    for(const patch of [{holderName:'<script>'},{surveysChecked:999},{pending:-1},{matches:[{...match,matchedAcres:Infinity}]},{matches:[{...match,identity:{...identity,villageCode:'foreign'}}]},{matches:[{...match,lastCheckedAt:'unknown'}]}])
      await expect(loadEstateHolderStatus(signal,undefined,vi.fn().mockResolvedValue({data:{...status,...patch},error:null}))).rejects.toThrow('could not be verified')
  })
  it('aborts account-stale results and prevents raw server errors entering UI',async()=>{
    const controller=new AbortController(),invoke=vi.fn().mockImplementation(async()=>{controller.abort();return {data:status,error:null}})
    await expect(loadEstateHolderStatus(controller.signal,undefined,invoke)).rejects.toMatchObject({name:'AbortError'})
    await expect(loadEstateHolderStatus(new AbortController().signal,undefined,vi.fn().mockResolvedValue({data:null,error:new Error('secret-owner-details')}))).rejects.not.toThrow('secret-owner-details')
  })
})
