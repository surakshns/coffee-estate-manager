import { emptyFarmProfile, hectares, type FarmProfile, type OfficialUpdate } from './farmIntelligence'
import type { EstateHolderStatus } from './estateHoldingsClient'
import { SURVEY_VILLAGES, parcelPoint, selectionPatch, type SurveySelection } from './farmSurveyMap'
import type { EstateMapParcel } from '../components/EstateMapCanvas'
import type { HoldingsAggregate } from '../../supabase/functions/_shared/farmEstateHoldings'

export function estateFarmDetails(status: EstateHolderStatus | null, maps: EstateMapParcel[]) {
  if (!status || (!status.matches.length && !status.excludedIdentities?.length && !status.excludedMatches?.length)) return null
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
  return { villages, surveyNumbers, anchor, includedIdentities: status.matches.map(match => match.identity), excludedIdentities: status.excludedIdentities ?? status.excludedMatches?.map(match => match.identity) ?? [] }
}
export type EstateFarmDetails = ReturnType<typeof estateFarmDetails>

/** Estate facts overlay land fields only; crop, policy and cultivation inputs stay independent. */
export function linkedFarmProfile(saved: FarmProfile | null, details: EstateFarmDetails, totals: HoldingsAggregate): FarmProfile | null {
  if (!details) return saved
  const profile = saved ?? emptyFarmProfile()
  const source = profile.estate.location_source
  const removedSource = Boolean(source && details.excludedIdentities.some(identity =>
    identity.villageCode === source.village_code && identity.surveyNumber === source.survey_number && (
      source.level === 'whole_survey'
        ? !details.includedIdentities.some(included => included.villageCode === source.village_code && included.surveyNumber === source.survey_number)
        : identity.hissaNumber === source.hissa && (source.surnoc == null || identity.surnoc === source.surnoc)
    )))
  const surveyNumbers = profile.estate.survey_numbers.filter(number => {
    const value = number.trim().replace(/\s*\/\s*/g, '/')
    if (details.surveyNumbers.includes(value)) return true
    return !details.excludedIdentities.some(identity => value === `${identity.surveyNumber}/${identity.hissaNumber}` || (
      value === identity.surveyNumber && !details.includedIdentities.some(included => included.surveyNumber === identity.surveyNumber)
    ))
  })
  const removedLand = removedSource || surveyNumbers.length !== profile.estate.survey_numbers.length
  const estate = {
    ...profile.estate, survey_numbers: surveyNumbers,
    // A saved profile does not record whether its total was typed or copied.
    // Once its land references are removed, keep the area unknown rather than
    // retain the old total or force zero against independently entered blocks.
    total_area: removedLand ? null : profile.estate.total_area,
    ...(removedSource ? { location_source: null, latitude: null, longitude: null, village: null, elevation_m: null } : {}),
  }
  if (!details.includedIdentities.length) return saved ? { ...profile, estate } : null
  const location = details.anchor ? selectionPatch(details.anchor) : { latitude: null, longitude: null, location_source: null }
  const recordedArea = totals.totalAcres === null ? null : estate.area_unit === 'hectare' ? hectares(totals.totalAcres, 'acre') : totals.totalAcres
  // Removing a match does not revise independently entered cultivation/blocks.
  // Keep their profile editable when the remaining owned share is smaller;
  // the Our Estate card still reports the exact included recorded acreage.
  const retainedAreaConflict = details.excludedIdentities.length > 0 && recordedArea !== null && (
    (estate.cultivated_area !== null && estate.cultivated_area > recordedArea) ||
    profile.blocks.reduce((area, block) => area + (block.area === null ? 0 : hectares(block.area, block.area_unit)), 0) > hectares(recordedArea, estate.area_unit) + 1e-8
  )
  return { ...profile, estate: {
    ...estate, ...location,
    state: 'Karnataka', district: 'Hassan', taluk: 'Sakleshpur', hobli: 'Kasaba',
    village: details.villages.length === 1 ? details.villages[0].name : null,
    survey_numbers: details.surveyNumbers,
    elevation_m: estate.elevation_m,
    // An incomplete scan is a subtotal, so it must not replace a confirmed profile total.
    total_area: totals.totalAcres === null ? estate.total_area : retainedAreaConflict ? null : recordedArea,
  } }
}

/** Assess village-specific notices against every matched village, rather than one arbitrary anchor. */
export function profileForEstateUpdate(profile: FarmProfile | null, details: EstateFarmDetails, update: OfficialUpdate): FarmProfile | null {
  if (!profile || !details?.villages.length || !update.village) return profile
  const name = update.village.trim().toLocaleLowerCase()
  const village = details.villages.find(item => item.name.toLocaleLowerCase() === name) ?? details.villages[0]
  return { ...profile, estate: { ...profile.estate, village: village.name } }
}
