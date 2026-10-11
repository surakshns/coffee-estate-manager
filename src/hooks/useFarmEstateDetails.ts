import { useEffect, useMemo, useState } from 'react'
import { loadSurveyParcels, loadVillageHissaParcels, SURVEY_VILLAGES } from '../lib/farmSurveyMap'
import { estateFarmDetails } from '../lib/farmEstateProfile'
import type { EstateHolderStatus } from '../lib/estateHoldingsClient'
import type { EstateMapParcel } from '../components/EstateMapCanvas'

export function useFarmEstateDetails(userId: string, status: EstateHolderStatus | null) {
  const villageCodes = [...new Set(status?.matches.map(match => match.identity.villageCode) ?? [])].sort().join(',')
  const key = `${userId}:${villageCodes}`
  const [state, setState] = useState<{ key: string; maps: EstateMapParcel[] }>({ key: '', maps: [] })
  useEffect(() => {
    const villages = SURVEY_VILLAGES.filter(village => villageCodes.split(',').includes(village.bhoomi))
    if (!villages.length) return
    let active = true
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 25000)
    const requests = villages.flatMap(village => [
      loadSurveyParcels(village, controller.signal).then(result => ({ village, level: 'whole_survey' as const, result })),
      loadVillageHissaParcels(village, controller.signal).then(result => ({ village, level: 'hissa' as const, result })),
    ])
    void Promise.allSettled(requests).then(results => {
      if (!active) return
      const maps = results.flatMap(result => result.status === 'fulfilled' ? result.value.result.parcels.map(parcel => ({ id: `${result.value.village.bhoomi}:${result.value.level}:${parcel.key}`, village: result.value.village, parcel, level: result.value.level, sourceUrl: result.value.result.sourceUrl, retrievedAt: result.value.result.retrievedAt })) : [])
      setState({ key, maps })
    }).finally(() => clearTimeout(timer))
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [key, villageCodes])
  const maps = state.key === key ? state.maps : []
  return { details: useMemo(() => estateFarmDetails(status, maps), [status, maps]), ready: !villageCodes || state.key === key }
}
