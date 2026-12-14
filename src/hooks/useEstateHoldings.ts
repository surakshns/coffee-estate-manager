import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadEstateHolderStatus, type EstateHolderStatus } from '../lib/estateHoldingsClient'
import type { RtcLookupRequest, RtcRecord } from '../lib/farmRtcClient'
import { aggregateMatches } from '../../supabase/functions/_shared/farmEstateHoldings'

// Each consumer is mounted with an account key; private state never crosses accounts.
export function useEstateHoldings(userId: string) {
  const [ready, setReady] = useState(false), [mutating, setMutating] = useState(false)
  const [status, setStatus] = useState<EstateHolderStatus | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null), mutationController = useRef<AbortController | null>(null), alive = useRef(false)
  const refresh = useCallback(async () => {
    if (mutationController.current) return
    controller.current?.abort()
    const request = new AbortController(); controller.current = request
    setLoading(true); setError('')
    try { const next = await loadEstateHolderStatus(request.signal); if (alive.current && !request.signal.aborted) setStatus(next) }
    catch (error) { if (alive.current && !request.signal.aborted) setError(error instanceof Error ? error.message : 'Your holder markers could not be loaded.') }
    finally { if (alive.current && !request.signal.aborted) { setLoading(false); setReady(true) } }
  }, [userId])
  useEffect(() => {
    alive.current = true; setStatus(null); void refresh()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 60000)
    const visible = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', visible)
    return () => { alive.current = false; controller.current?.abort(); mutationController.current?.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [refresh])
  const coverageComplete = Boolean(status && !status.pending && !status.unavailable && status.surveysTotal > 0 && status.surveysChecked === status.surveysTotal)
  const totals = useMemo(() => aggregateMatches(status?.matches ?? [], coverageComplete, status?.excludedIdentities ?? status?.excludedMatches?.map(match => match.identity) ?? []), [status, coverageComplete])
  let coverage = status ? `${status.recordsChecked} RTC records checked across ${status.surveysChecked} of ${status.surveysTotal} mapped surveys. ` : ''
  if (status) coverage += status.pending ? 'The background check continues while you are away. Acreage and markers currently include the matches found so far.' : status.unavailable ? `${status.unavailable} lookups could not be verified. Acreage is limited to the records checked successfully.` : coverageComplete ? 'All available RTC options for the mapped surveys have been checked.' : 'The mapped survey inventory is not yet complete.'
  if (totals.unknownCount > totals.overlapCount) coverage += ` ${totals.unknownCount - totals.overlapCount} included records have an unverified owned share or an extent that cannot yet be converted reliably and are excluded from the measured acreage.`
  if (totals.overlapCount) coverage += ' Whole-survey records that may overlap subdivisions are excluded from the acreage.'
  const mutate = useCallback(async (request: { mode: 'choose'; identity: RtcLookupRequest; holderName: string } | { mode: 'include' | 'exclude' | 'restore'; identity: RtcLookupRequest }) => {
    if (mutationController.current) throw new Error('An estate change is already being saved.')
    controller.current?.abort()
    const pending = new AbortController(); mutationController.current = pending
    setLoading(true); setMutating(true); setError('')
    try {
      const next = await loadEstateHolderStatus(pending.signal, request)
      if (next === null) throw new Error('Your estate profile is unavailable. Refresh and try again.')
      if (alive.current && !pending.signal.aborted) setStatus(next)
    } catch (cause) {
      if (alive.current && !pending.signal.aborted) setError(cause instanceof Error ? cause.message : 'The estate change could not be saved. Try again.')
      throw cause
    } finally {
      if (mutationController.current === pending) mutationController.current = null
      if (alive.current && !pending.signal.aborted) { setLoading(false); setMutating(false); setReady(true) }
    }
  }, [userId])
  const choose = useCallback((record: RtcRecord, holderName: string) => mutate({ mode: 'choose', identity: record.identity, holderName }), [mutate])
  const include = useCallback((identity: RtcLookupRequest) => mutate({ mode: 'include', identity }), [mutate])
  const exclude = useCallback((identity: RtcLookupRequest) => mutate({ mode: 'exclude', identity }), [mutate])
  const restore = useCallback((identity: RtcLookupRequest) => mutate({ mode: 'restore', identity }), [mutate])
  const loadedRecord = useCallback(() => { if (status?.holderName) void refresh() }, [status?.holderName, refresh])
  return { status, loading, ready, mutating, error, totals, coverage, refresh, choose, include, exclude, restore, loadedRecord }
}
