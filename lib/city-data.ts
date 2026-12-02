/**
 * Static city configuration shared by the database seeder and the offline
 * fallback: monitored junction locations and the emergency facility directory.
 *
 * This file intentionally holds no incidents, vehicles, queues or signal state.
 * Operational data comes from PostgreSQL, and traffic flow comes from the
 * configured feed. When the database is unreachable the app reports an empty
 * operational state rather than inventing one.
 */

export type JunctionSeed = {
  id: string
  name: string
  lat: number
  lon: number
}

export type FacilitySeed = {
  id: string
  name: string
  kind: 'hospital' | 'fire-station' | 'police-station'
  lat: number
  lon: number
  phone: string
  address: string
}

export const CITY_CENTER = { lat: 12.9352, lon: 77.6412 }

/** Signalised junctions that the operations team monitors. */
export const JUNCTIONS: JunctionSeed[] = [
  { id: 'jxn-silk', name: 'Silk Board Junction', lat: 12.9177, lon: 77.6245 },
  { id: 'jxn-marath', name: 'Marathahalli Junction', lat: 12.9592, lon: 77.7011 },
  { id: 'jxn-hebbal', name: 'Hebbal Flyover Loop', lat: 13.0358, lon: 77.597 },
  { id: 'jxn-krg', name: 'Koramangala Sony Signal', lat: 12.942, lon: 77.617 },
  { id: 'jxn-mekhri', name: 'Mekhri Circle', lat: 13.01, lon: 77.581 },
  { id: 'jxn-krpuram', name: 'KR Puram Cable Bridge', lat: 13.0055, lon: 77.6782 },
  { id: 'jxn-bellandur', name: 'Bellandur Signal', lat: 12.926, lon: 77.676 },
  { id: 'jxn-jayanagar', name: 'Jayanagar 4th Block', lat: 12.925, lon: 77.583 },
  { id: 'jxn-yeshwanthpur', name: 'Yeshwanthpur Circle', lat: 13.028, lon: 77.554 },
  { id: 'jxn-domlur', name: 'Domlur Flyover', lat: 12.961, lon: 77.638 },
  { id: 'jxn-bommanahalli', name: 'Bommanahalli Signal', lat: 12.9, lon: 77.619 },
  { id: 'jxn-ecity', name: 'Electronic City Toll', lat: 12.845, lon: 77.66 },
]

/** Public hospital, fire and police contacts used when the live OSM lookup is unavailable. */
export const FACILITIES: FacilitySeed[] = [
  { id: 'fac-hos-1', name: 'Manipal Hospital, Old Airport Road', kind: 'hospital', lat: 12.958, lon: 77.649, phone: '080 2502 4444', address: '98 Hal Airport Rd, Kodihalli' },
  { id: 'fac-hos-2', name: 'St. John’s Medical College Hospital', kind: 'hospital', lat: 12.93, lon: 77.62, phone: '080 2206 5000', address: 'Sarjapur Road, Koramangala' },
  { id: 'fac-hos-3', name: 'Fortis Hospital, Bannerghatta', kind: 'hospital', lat: 12.908, lon: 77.598, phone: '080 6621 4444', address: 'Bannerghatta Main Rd' },
  { id: 'fac-hos-4', name: 'Victoria Hospital', kind: 'hospital', lat: 12.961, lon: 77.573, phone: '080 2670 1150', address: 'Fort Road, New Tharagupet' },
  { id: 'fac-fire-1', name: 'Fire Station — Ulsoor', kind: 'fire-station', lat: 12.982, lon: 77.623, phone: '101', address: 'Ulsoor Lake Rd' },
  { id: 'fac-fire-2', name: 'Fire Station — Koramangala', kind: 'fire-station', lat: 12.935, lon: 77.613, phone: '101', address: '7th Block, Koramangala' },
  { id: 'fac-fire-3', name: 'Fire Station — Yeshwanthpur', kind: 'fire-station', lat: 13.024, lon: 77.555, phone: '101', address: 'Dr Rajkumar Rd, Yeshwanthpur' },
  { id: 'fac-pol-1', name: 'Koramangala Police Station', kind: 'police-station', lat: 12.9345, lon: 77.621, phone: '100', address: '80 Feet Rd, 6th Block' },
  { id: 'fac-pol-2', name: 'Indiranagar Police Station', kind: 'police-station', lat: 12.972, lon: 77.64, phone: '100', address: '80 Feet Rd, Indiranagar' },
  { id: 'fac-pol-3', name: 'Electronic City Police Station', kind: 'police-station', lat: 12.851, lon: 77.66, phone: '100', address: 'Phase 1, Electronic City' },
]
