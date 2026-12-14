import { describe, expect, it, vi } from 'vitest'
import { estateFarmDetails, linkedFarmProfile, profileForEstateUpdate } from './farmEstateProfile'
import { emptyFarmProfile, emptyBlockCrop, matchUpdate, type OfficialUpdate } from './farmIntelligence'
import { SURVEY_VILLAGES, type SurveyParcel } from './farmSurveyMap'
import type { EstateHolderStatus } from './estateHoldingsClient'
import type { EstateMapParcel } from '../components/EstateMapCanvas'
import { aggregateMatches } from '../../supabase/functions/_shared/farmEstateHoldings'
vi.mock('./supabase', () => ({ supabase: {} }))

const status: EstateHolderStatus = {
  holderName: 'Synthetic estate holder', configuredAt: '2026-10-07T03:00:00Z',
  matches: [
    { identity: { villageCode: '2301110012', surveyNumber: '418', surnoc: '*', hissaNumber: '2' }, matchedAcres: 3.25, landCode: 'synthetic-418', lastCheckedAt: '2026-10-07T03:00:00Z' },
    { identity: { villageCode: '2301110038', surveyNumber: '67', surnoc: '*', hissaNumber: '3' }, matchedAcres: 3.875, landCode: 'synthetic-67', lastCheckedAt: '2026-10-07T03:00:00Z' },
  ], surveysTotal: 2, surveysChecked: 1, recordsChecked: 2, pending: 1, unavailable: 0, lastCheckedAt: '2026-10-07T03:00:00Z',
}
const parcel: SurveyParcel = { key: '418::', survey: '418', surnoc: null, hissa: null, polygons: [[[[75, 13], [75.01, 13], [75.01, 13.01], [75, 13.01], [75, 13]]]] }
const whole: EstateMapParcel = { id: 'whole-418', village: SURVEY_VILLAGES[0], parcel, level: 'whole_survey', sourceUrl: 'https://kgis.ksrsac.in/test', retrievedAt: '2026-10-07T03:00:00Z' }
const exact: EstateMapParcel = { ...whole, id: 'hissa-418', level: 'hissa', parcel: { ...parcel, key: '418:*:2', surnoc: '*', hissa: '2' } }
const whole67: EstateMapParcel = { ...whole, id: 'whole-67', village: SURVEY_VILLAGES[1], parcel: { ...parcel, key: '67::', survey: '67' } }

describe('Our Estate facts for Farm Intelligence', () => {
  it('clears removed saved references even when the matching job snapshot no longer exists', () => {
    const saved = linkedFarmProfile(null, estateFarmDetails(status, [exact]), aggregateMatches(status.matches, true))!
    const removed = { ...status, matches: [], excludedMatches: [], excludedIdentities: status.matches.map(match => match.identity) }
    const details = estateFarmDetails(removed, [])!
    expect(details.excludedIdentities).toEqual(removed.excludedIdentities)
    expect(linkedFarmProfile(saved, details, aggregateMatches([]))!.estate).toMatchObject({ total_area: null, survey_numbers: [], location_source: null, latitude: null, longitude: null })
  })
  it('uses an exact matched Hissa as the map reference and includes every matched village and survey', () => {
    const details = estateFarmDetails(status, [whole67, whole, exact])!
    expect(details.villages.map(village => village.name)).toEqual(['Hebbasale', 'Devihalli'])
    expect(details.surveyNumbers).toEqual(['67/3', '418/2'])
    expect(details.anchor).toMatchObject({ village: SURVEY_VILLAGES[0], parcel: exact.parcel, level: 'hissa' })
    expect(details.anchor!.latitude).toBeGreaterThan(13)
    expect(details.anchor!.longitude).toBeGreaterThan(75)
  })
  it('keeps partial acreage separate from confirmed area, crops, cultivated land and policy details', () => {
    const saved = emptyFarmProfile()
    saved.estate.total_area = 9; saved.estate.cultivated_area = 6; saved.estate.elevation_m = 950
    saved.blocks = [{ name: 'Mixed block', area: 6, area_unit: 'acre', latitude: null, longitude: null, irrigation_type: null, water_source: null, notes: null, crops: [emptyBlockCrop('COFFEE'), emptyBlockCrop('PEPPER')] }]
    saved.insurance[0].currently_insured = true
    const totals = aggregateMatches(status.matches, false)
    const linked = linkedFarmProfile(saved, estateFarmDetails(status, [exact]), totals)!
    expect(totals.knownAcres).toBe(7.125)
    expect(linked.estate).toMatchObject({ total_area: 9, cultivated_area: 6, elevation_m: 950, survey_numbers: ['67/3', '418/2'], village: null })
    expect(linked.blocks).toBe(saved.blocks); expect(linked.insurance).toBe(saved.insurance)
    expect(saved.estate.survey_numbers).toEqual([])
  })
  it('converts a complete recorded estate total into the saved unit without inventing overall agricultural landholding', () => {
    const saved = emptyFarmProfile(); saved.estate.area_unit = 'hectare'
    const linked = linkedFarmProfile(saved, estateFarmDetails(status, []), aggregateMatches(status.matches, true))!
    expect(linked.estate.total_area).toBeCloseTo(7.125 * .40468564224)
    expect(linked.estate.area_unit).toBe('hectare')
    expect(linked.estate.cultivated_area).toBeNull()
    expect(linked.farmer.total_agricultural_landholding).toBeNull()
  })
  it('starts from linked land facts without inferring crop presence or treating a subtotal as a final area', () => {
    const linked = linkedFarmProfile(null, estateFarmDetails(status, []), aggregateMatches(status.matches, false))!
    expect(linked.estate).toMatchObject({ state: 'Karnataka', district: 'Hassan', taluk: 'Sakleshpur', hobli: 'Kasaba', latitude: null, longitude: null, total_area: null })
    expect(linked.blocks).toEqual([])
    expect(linked.insurance.every(policy => policy.currently_insured === null)).toBe(true)
  })
  it('uses the public whole-survey point for unmapped 67/3 and leaves estimated shading out of profile data', () => {
    const single = { ...status, matches: [status.matches[1]] }
    const linked = linkedFarmProfile(null, estateFarmDetails(single, [whole67]), aggregateMatches(single.matches))!
    expect(linked.estate.location_source).toMatchObject({ level: 'whole_survey', survey_number: '67', hissa: null, parcel_details: { record_match: 'not_checked' } })
    expect(linked.estate).toMatchObject({ village: 'Devihalli', total_area: null, survey_numbers: ['67/3'] })
  })
  it('matches village-specific notices in either owned village and excludes another village', () => {
    const saved = emptyFarmProfile()
    saved.blocks = [{ name: 'Coffee block', area: null, area_unit: 'acre', latitude: null, longitude: null, irrigation_type: null, water_source: null, notes: null, crops: [emptyBlockCrop('COFFEE')] }]
    const details = estateFarmDetails(status, []), profile = linkedFarmProfile(saved, details, aggregateMatches(status.matches))!
    const update = { category: 'government', crops: ['COFFEE'], state: 'Karnataka', district: 'Hassan', taluk: 'Sakleshpur', verification_status: 'OFFICIAL_CONFIRMED', source_authority_level: 1, title: 'Local coffee notice', summary: 'Local notice', details: {}, effective_until: null, application_deadline: null } as OfficialUpdate
    for (const village of ['Hebbasale', 'Devihalli']) {
      const notice = { ...update, village }
      const match = matchUpdate(notice, profileForEstateUpdate(profile, details, notice)!)
      expect(match.relevant).toBe(true); expect(match.reasons).toContain(`Matches ${village}.`)
    }
    const other = { ...update, village: 'Another village' }
    expect(matchUpdate(other, profileForEstateUpdate(profile, details, other)!).relevant).toBe(false)
  })
  it('keeps the existing profile when there are no private matches', () => {
    const saved = emptyFarmProfile()
    const details = estateFarmDetails({ ...status, matches: [] }, [whole])
    expect(details).toBeNull()
    expect(linkedFarmProfile(saved, details, aggregateMatches([]))).toBe(saved)
    expect(linkedFarmProfile(null, details, aggregateMatches([]))).toBeNull()
  })
  it('removes excluded saved land references without discarding farm blocks or policies', () => {
    const saved = linkedFarmProfile(emptyFarmProfile(), estateFarmDetails(status, [exact]), aggregateMatches(status.matches, true))!
    saved.estate.survey_numbers.push('9/1'); saved.estate.cultivated_area = 6; saved.estate.elevation_m = 950
    saved.blocks = [{ name: 'Mixed block', area: 6, area_unit: 'acre', latitude: null, longitude: null, irrigation_type: null, water_source: null, notes: null, crops: [emptyBlockCrop('COFFEE'), emptyBlockCrop('PEPPER')] }]
    saved.insurance[0].currently_insured = true
    const excluded = { ...status, matches: [], excludedMatches: status.matches }
    const details = estateFarmDetails(excluded, [exact])!
    expect(details.surveyNumbers).toEqual([]); expect(details.villages).toEqual([]); expect(details.anchor).toBeNull()
    for (const complete of [false, true]) {
      const linked = linkedFarmProfile(saved, details, aggregateMatches([], complete))!
      expect(linked.estate).toMatchObject({ survey_numbers: ['9/1'], location_source: null, latitude: null, longitude: null, village: null, elevation_m: null, total_area: null, cultivated_area: 6 })
      expect(linked.blocks).toBe(saved.blocks); expect(linked.insurance).toBe(saved.insurance)
    }
    expect(saved.estate.location_source?.survey_number).toBe('418')
    expect(saved.estate.survey_numbers).toEqual(['67/3', '418/2', '9/1'])
    expect(linkedFarmProfile(null, details, aggregateMatches([]))).toBeNull()
  })
  it('clears an excluded Hissa whole-survey fallback, including its bare saved survey number', () => {
    const one = { ...status, matches: [status.matches[1]] }
    const saved = linkedFarmProfile(emptyFarmProfile(), estateFarmDetails(one, [whole67]), aggregateMatches(one.matches, true))!
    saved.estate.survey_numbers = ['67']
    const excluded = { ...one, matches: [], excludedMatches: one.matches }
    const linked = linkedFarmProfile(saved, estateFarmDetails(excluded, [whole67]), aggregateMatches([], false))!
    expect(linked.estate).toMatchObject({ survey_numbers: [], location_source: null, latitude: null, longitude: null, village: null, total_area: null })
  })
  it('preserves unrelated manual details and another Hissa in the same survey', () => {
    const otherHissa = { ...whole67, level: 'hissa' as const, parcel: { ...whole67.parcel, key: '67:*:4', surnoc: '*', hissa: '4' } }
    const saved = linkedFarmProfile(emptyFarmProfile(), estateFarmDetails({ ...status, matches: [{ ...status.matches[1], identity: { ...status.matches[1].identity, hissaNumber: '4' } }] }, [otherHissa]), aggregateMatches(status.matches, true))!
    const excluded = { ...status, matches: [], excludedMatches: [status.matches[1]] }
    const linked = linkedFarmProfile(saved, estateFarmDetails(excluded, [whole67]), aggregateMatches([], true))!
    expect(linked.estate).toEqual(saved.estate)
    const manual = emptyFarmProfile(); manual.estate.total_area = 10; manual.estate.latitude = 13; manual.estate.longitude = 75; manual.estate.survey_numbers = ['9/1']
    expect(linkedFarmProfile(manual, estateFarmDetails(excluded, []), aggregateMatches([], false))!.estate).toEqual(manual.estate)
  })
  it('replaces a removed source with the remaining estate and leaves conflicting cultivation areas independent', () => {
    const saved = linkedFarmProfile(emptyFarmProfile(), estateFarmDetails(status, [exact]), aggregateMatches(status.matches, true))!
    saved.estate.cultivated_area = 6
    const remaining = { ...status, matches: [status.matches[1]], excludedMatches: [status.matches[0]] }
    for (const complete of [false, true]) {
      const linked = linkedFarmProfile(saved, estateFarmDetails(remaining, [whole67]), aggregateMatches(remaining.matches, complete))!
      expect(linked.estate).toMatchObject({ survey_numbers: ['67/3'], village: 'Devihalli', total_area: null, cultivated_area: 6, location_source: { survey_number: '67', level: 'whole_survey' } })
    }
    saved.estate.cultivated_area = null
    expect(linkedFarmProfile(saved, estateFarmDetails(remaining, [whole67]), aggregateMatches(remaining.matches, true))!.estate.total_area).toBe(3.875)
    saved.blocks = [{ name: 'Kept block', area: 2, area_unit: 'hectare', latitude: null, longitude: null, irrigation_type: null, water_source: null, notes: null, crops: [emptyBlockCrop('COFFEE')] }]
    const linked = linkedFarmProfile(saved, estateFarmDetails(remaining, [whole67]), aggregateMatches(remaining.matches, true))!
    expect(linked.estate.total_area).toBeNull(); expect(linked.blocks).toBe(saved.blocks)
  })
})
