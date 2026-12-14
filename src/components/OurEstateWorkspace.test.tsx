// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OurEstateWorkspace } from './OurEstateWorkspace'
import type { EstateHolderStatus } from '../lib/estateHoldingsClient'
import type { RtcLookupRequest, RtcRecord } from '../lib/farmRtcClient'

const api = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('../lib/estateHoldingsClient', () => ({ loadEstateHolderStatus: api.load }))
const identity = { villageCode: '2301110038' as const, surveyNumber: '72', surnoc: '*', hissaNumber: '4' }
const record = { identity } as RtcRecord
vi.mock('./OurEstate', () => ({ OurEstate: (props: {
  targetName?: string; ownershipLoading: boolean; ownershipStatus: string; ownershipTotalAcres: number;
  ownershipMatches: RtcLookupRequest[]; excludedOwnershipMatches: RtcLookupRequest[]; ownershipSaving: boolean;
  manuallyIncludedMatches: RtcLookupRequest[];
  onChooseHolder: (record: RtcRecord, name: string) => Promise<void>; onRefreshOwnership: () => void;
  onExcludeOwnership: (identity: RtcLookupRequest) => Promise<void>; onRestoreOwnership: (identity: RtcLookupRequest) => Promise<void>;
  onIncludeOwnership: (identity: RtcLookupRequest) => Promise<void>;
}) => <div>
  <span>{props.targetName ?? 'Unconfigured'}</span><span>{props.ownershipStatus}</span><span>{props.ownershipTotalAcres} acres</span>
  <button disabled={props.ownershipLoading} onClick={() => void props.onChooseHolder(record, 'Synthetic holder').catch(() => {})}>Choose holder</button>
  <button onClick={props.onRefreshOwnership}>Refresh status</button>
  <span>{props.ownershipMatches?.length ?? 0} included</span><span>{props.excludedOwnershipMatches?.length ?? 0} removed</span>
  <span>{props.manuallyIncludedMatches?.length ?? 0} added by you</span>
  <button disabled={props.ownershipSaving} onClick={() => void props.onIncludeOwnership(identity).catch(() => {})}>Add survey</button>
  <button disabled={props.ownershipSaving} onClick={() => void props.onExcludeOwnership(identity).catch(() => {})}>Remove survey</button>
  <button disabled={props.ownershipSaving} onClick={() => void props.onRestoreOwnership(identity).catch(() => {})}>Restore survey</button>
</div> }))
const status: EstateHolderStatus = { holderName: 'Synthetic holder', configuredAt: '2026-10-07T03:00:00Z', matches: [{ identity, matchedAcres: 1.25, landCode: 'synthetic-land', lastCheckedAt: '2026-10-07T03:00:00Z' }], surveysTotal: 2, surveysChecked: 1, recordsChecked: 1, pending: 1, unavailable: 0, lastCheckedAt: '2026-10-07T03:00:00Z' }
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); api.load.mockResolvedValue(null) })
afterEach(() => { cleanup(); vi.useRealTimers() })
async function settle() { await act(async () => {}) }

describe('Our Estate account workspace', () => {
  it('saves exact manual inclusion, cancels an old poll and retains unknown acreage', async () => {
    const empty = { ...status, matches: [] }
    api.load.mockResolvedValueOnce(empty)
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    let finishPoll!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finishPoll = resolve }))
    fireEvent.click(screen.getByText('Refresh status')); await settle()
    const pollSignal = api.load.mock.calls[1][0] as AbortSignal
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Add survey')); await settle()
    expect(api.load.mock.calls[2][1]).toEqual({ mode: 'include', identity })
    expect(pollSignal.aborted).toBe(true)
    fireEvent.click(screen.getByText('Add survey'))
    fireEvent(document, new Event('visibilitychange'))
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    expect(api.load).toHaveBeenCalledTimes(3)
    const manual = { ...status, matches: [{ ...status.matches[0], matchedAcres: null, manuallyIncluded: true }] }
    await act(async () => finish(manual))
    await act(async () => finishPoll(empty))
    expect(screen.getByText('1 included')).toBeTruthy(); expect(screen.getByText('1 added by you')).toBeTruthy()
    expect(screen.getByText('0 acres')).toBeTruthy()
    expect(screen.getByText(/unverified owned share/)).toBeTruthy()
    api.load.mockRejectedValueOnce(new Error('Could not save inclusion.'))
    fireEvent.click(screen.getByText('Add survey')); await settle()
    expect(screen.getByText('1 included')).toBeTruthy()
  })
  it('aborts manual inclusion on account change without sharing its result', async () => {
    api.load.mockResolvedValueOnce({ ...status, matches: [] })
    const view = render(<OurEstateWorkspace userId="first-account" />); await settle()
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Add survey')); await settle()
    const signal = api.load.mock.calls[1][0] as AbortSignal
    view.rerender(<OurEstateWorkspace userId="second-account" />)
    expect(signal.aborted).toBe(true)
    await act(async () => finish({ ...status, matches: [{ ...status.matches[0], manuallyIncluded: true }] }))
    expect(screen.getByText('Unconfigured')).toBeTruthy(); expect(screen.getByText('0 added by you')).toBeTruthy()
  })
  it('does not count a potentially overlapping whole record after its Hissa is removed', async () => {
    const whole = { ...status.matches[0], identity: { ...identity, hissaNumber: '*' }, matchedAcres: 6, landCode: 'synthetic-whole' }
    api.load.mockResolvedValueOnce({ ...status, matches: [whole, ...status.matches] })
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    expect(screen.getByText('1.25 acres')).toBeTruthy()
    api.load.mockResolvedValueOnce({ ...status, matches: [whole], excludedIdentities: [identity] })
    fireEvent.click(screen.getByText('Remove survey')); await settle()
    expect(screen.getByText('0 acres')).toBeTruthy()
    expect(screen.queryByText('6 acres')).toBeNull()
    expect(screen.getByText(/Whole-survey records that may overlap subdivisions/)).toBeTruthy()
  })
  it('keeps a removed survey restorable after its worker snapshot is replaced', async () => {
    api.load.mockResolvedValueOnce({ ...status, matches: [], excludedMatches: [], excludedIdentities: [identity] })
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    expect(screen.getByText('1 removed')).toBeTruthy()
    api.load.mockResolvedValueOnce(status)
    fireEvent.click(screen.getByText('Restore survey')); await settle()
    expect(api.load.mock.calls.at(-1)?.[1]).toEqual({ mode: 'restore', identity })
    expect(screen.getByText('0 removed')).toBeTruthy()
  })
  it('persists removal, keeps polling from interrupting it, and restores the exact record and acreage', async () => {
    api.load.mockResolvedValueOnce(status)
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Remove survey')); await settle()
    expect(api.load.mock.calls[1][1]).toEqual({ mode: 'exclude', identity })
    const signal = api.load.mock.calls[1][0] as AbortSignal
    fireEvent(document, new Event('visibilitychange'))
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    expect(api.load).toHaveBeenCalledTimes(2); expect(signal.aborted).toBe(false)
    const removed = { ...status, matches: [], excludedMatches: status.matches }
    await act(async () => finish(removed))
    expect(screen.getByText('0 acres')).toBeTruthy(); expect(screen.getByText('1 removed')).toBeTruthy()
    api.load.mockResolvedValue(removed)
    fireEvent.click(screen.getByText('Refresh status')); await settle()
    expect(screen.getByText('0 included')).toBeTruthy()
    api.load.mockResolvedValueOnce(status)
    fireEvent.click(screen.getByText('Restore survey')); await settle()
    expect(api.load.mock.calls.at(-1)?.[1]).toEqual({ mode: 'restore', identity })
    expect(screen.getByText('1.25 acres')).toBeTruthy(); expect(screen.getByText('1 included')).toBeTruthy()
  })
  it('aborts a pending ownership change on account switch and ignores its result', async () => {
    api.load.mockResolvedValueOnce(status)
    const view = render(<OurEstateWorkspace userId="first-account" />); await settle()
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Remove survey')); await settle()
    const signal = api.load.mock.calls[1][0] as AbortSignal
    view.rerender(<OurEstateWorkspace userId="second-account" />)
    expect(signal.aborted).toBe(true)
    await act(async () => finish({ ...status, matches: [], excludedMatches: status.matches }))
    expect(screen.getByText('Unconfigured')).toBeTruthy(); expect(screen.getByText('0 removed')).toBeTruthy()
  })
  it('does not restore an old poll response after removal, and keeps ownership when a removal fails', async () => {
    api.load.mockResolvedValueOnce(status)
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    api.load.mockRejectedValueOnce(new Error('Could not save removal.'))
    fireEvent.click(screen.getByText('Remove survey')); await settle()
    expect(screen.getByText('1.25 acres')).toBeTruthy(); expect(screen.getByText('1 included')).toBeTruthy()
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Refresh status')); await settle()
    const signal = api.load.mock.calls.at(-1)![0] as AbortSignal
    api.load.mockResolvedValueOnce({ ...status, matches: [], excludedMatches: status.matches })
    fireEvent.click(screen.getByText('Remove survey')); await settle()
    expect(signal.aborted).toBe(true)
    await act(async () => finish(status))
    expect(screen.getByText('0 acres')).toBeTruthy(); expect(screen.getByText('0 included')).toBeTruthy()
  })
  it('retains partial acreage and honestly reports unknown shares and incomplete inventory', async () => {
    api.load.mockResolvedValue({ ...status, matches: [...status.matches, { ...status.matches[0], landCode: 'unknown-land', matchedAcres: null }] })
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    expect(screen.getByText('1.25 acres')).toBeTruthy()
    expect(screen.getByText(/background check continues/)).toBeTruthy()
    expect(screen.getByText(/1 included records have an unverified owned share/)).toBeTruthy()
    api.load.mockResolvedValue({ ...status, surveysTotal: 0, surveysChecked: 0, pending: 0 })
    fireEvent.click(screen.getByText('Refresh status')); await settle()
    expect(screen.getByText(/inventory is not yet complete/)).toBeTruthy()
    expect(screen.queryByText(/All available RTC options/)).toBeNull()
  })
  it('does not interrupt holder verification with visibility or periodic status refreshes', async () => {
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Choose holder')); await settle()
    const signal = api.load.mock.calls[1][0] as AbortSignal
    fireEvent(document, new Event('visibilitychange'))
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    expect(api.load).toHaveBeenCalledTimes(2); expect(signal.aborted).toBe(false)
    await act(async () => finish(status))
    expect(screen.getByText('Synthetic holder')).toBeTruthy()
    api.load.mockResolvedValue(status)
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    expect(api.load).toHaveBeenCalledTimes(3)
  })
  it('clears an old account immediately and ignores its unfinished status response', async () => {
    api.load.mockResolvedValueOnce(status)
    const view = render(<OurEstateWorkspace userId="first-account" />); await settle()
    expect(screen.getByText('Synthetic holder')).toBeTruthy()
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Refresh status')); await settle()
    const signal = api.load.mock.calls[1][0] as AbortSignal
    view.rerender(<OurEstateWorkspace userId="second-account" />)
    expect(screen.queryByText('Synthetic holder')).toBeNull(); expect(signal.aborted).toBe(true)
    await act(async () => finish(status))
    expect(screen.getByText('Unconfigured')).toBeTruthy()
    expect(screen.getByText('0 acres')).toBeTruthy()
  })
  it('aborts a pending holder choice on account change and does not inherit its result', async () => {
    const view = render(<OurEstateWorkspace userId="first-account" />); await settle()
    let finish!: (value: EstateHolderStatus) => void
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Choose holder')); await settle()
    const signal = api.load.mock.calls[1][0] as AbortSignal
    view.rerender(<OurEstateWorkspace userId="second-account" />)
    expect(signal.aborted).toBe(true)
    await act(async () => finish(status))
    expect(screen.queryByText('Synthetic holder')).toBeNull()
    expect(screen.getByText('Unconfigured')).toBeTruthy()
  })
  it('keeps markers after a status failure and allows a fresh retry', async () => {
    api.load.mockResolvedValueOnce(status)
    render(<OurEstateWorkspace userId="first-account" />); await settle()
    api.load.mockRejectedValueOnce(new Error('Markers temporarily unavailable.'))
    fireEvent.click(screen.getByText('Refresh status')); await settle()
    expect(screen.getByText('Synthetic holder')).toBeTruthy()
    expect(screen.getByText('1.25 acres')).toBeTruthy()
    api.load.mockResolvedValue(status)
    fireEvent.click(screen.getByText('Refresh status')); await settle()
    expect(api.load).toHaveBeenCalledTimes(3)
  })
})
