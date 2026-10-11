import { emptyFarmProfile, hectares, type FarmProfile, type OfficialUpdate } from './farmIntelligence'
import type { EstateHolderStatus } from './estateHoldingsClient'
import { SURVEY_VILLAGES, parcelPoint, selectionPatch, type SurveySelection } from './farmSurveyMap'
import type { EstateMapParcel } from '../components/EstateMapCanvas'
import type { HoldingsAggregate } from '../../supabase/functions/_shared/farmEstateHoldings'

export function estateFarmDetails(status: EstateHolderStatus | null, maps: EstateMapParcel[]) {
  if (!status?.matches.length) return null
  const villages = SURVEY_VILLAGES.filter(village => status.matches.some(match => match.identity.villageCode === village.bhoomi))
  const surveyNumbers = [...new Set(status.matches.map(({ identity }) => `${identity.surveyNumber}/${identity.hissaNumber}`))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const candidates = status.matches.flatMap(({ identity }) => {
    const sameSurvey = (item: EstateMapParcel) => item.village.bhoomi === identity.villageCode && item.parcel.survey === identity.surveyNumber
    const exact = maps.find(item => item.level === 'hissa' && sameSurvey(item) && item.parcel.surnoc === identity.surnoc && item.parcel.hissa === identity.hissaNumber)
    const item = exact ?? maps.find(item => item.level === 'whole_survey' && sameSurvey(item))
    return item ? [item] : []
  }).sort((a, b) => Number(b.level === 'hissa') - Number(a.level === 'hissa') || a.id.localeCompare(b.id, 'en', { numeric: true }))
  let anchor: SurveySelection | null = null
  for (const item of candidates) {
    try {
      const [longitude, latitude] = parcelPoint(item.parcel)
      anchor = { village: item.village, parcel: item.parcel, latitude, longitude, level: item.level, sourceUrl: item.sourceUrl, retrievedAt: item.retrievedAt }
      break
    } catch { /* A missing point does not discard the matching record or acreage. */ }
  }
  return { villages, surveyNumbers, anchor }
}
export type EstateFarmDetails = ReturnType<typeof estateFarmDetails>

/** Estate facts overlay land fields only; crop, policy and cultivation inputs stay independent. */
export function linkedFarmProfile(saved: FarmProfile | null, details: EstateFarmDetails, totals: HoldingsAggregate): FarmProfile | null {
  if (!details) return saved
  const profile = saved ?? emptyFarmProfile()
  const location = details.anchor ? selectionPatch(details.anchor) : { latitude: null, longitude: null, location_source: null }
  return { ...profile, estate: {
    ...profile.estate, ...location,
    state: 'Karnataka', district: 'Hassan', taluk: 'Sakleshpur', hobli: 'Kasaba',
    village: details.villages.length === 1 ? details.villages[0].name : null,
    survey_numbers: details.surveyNumbers,
    elevation_m: profile.estate.elevation_m,
    // An incomplete scan is a subtotal, so it must not replace a confirmed profile total.
    total_area: totals.totalAcres === null ? profile.estate.total_area : profile.estate.area_unit === 'hectare' ? hectares(totals.totalAcres, 'acre') : totals.totalAcres,
  } }
}

/** Assess village-specific notices against every matched village, rather than one arbitrary anchor. */
export function profileForEstateUpdate(profile: FarmProfile | null, details: EstateFarmDetails, update: OfficialUpdate): FarmProfile | null {
  if (!profile || !details?.villages.length || !update.village) return profile
  const name = update.village.trim().toLocaleLowerCase()
  const village = details.villages.find(item => item.name.toLocaleLowerCase() === name) ?? details.villages[0]
  return { ...profile, estate: { ...profile.estate, village: village.name } }
}
