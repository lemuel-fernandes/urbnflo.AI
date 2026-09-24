export type Role = 'admin' | 'traffic-operator' | 'service-staff' | 'public-user'

export type IncidentStatus = 'reported' | 'dispatched' | 'resolved'
export type IncidentKind = 'collision' | 'breakdown' | 'flood' | 'fire' | 'medical' | 'signal' | 'other'
export type IncidentSeverity = 'low' | 'medium' | 'high'

export type IncidentRecord = {
  id: string
  title: string
  description: string
  kind: IncidentKind
  severity: IncidentSeverity
  status: IncidentStatus
  lat: number
  lon: number
  address: string | null
  reportedByName: string | null
  assignee: string | null
  createdAt: string
  updatedAt: string
}

export type JunctionMode = 'adaptive' | 'fixed' | 'manual'
export type JunctionStatus = 'online' | 'degraded' | 'offline'

export type JunctionRecord = {
  id: string
  name: string
  lat: number
  lon: number
  mode: JunctionMode
  status: JunctionStatus
  queueMeters: number
  updatedAt: string
}

export type VehicleType = 'ambulance' | 'fire-engine' | 'patrol'
export type VehicleStatus = 'available' | 'en-route' | 'maintenance'

export type VehicleRecord = {
  id: string
  callsign: string
  type: VehicleType
  status: VehicleStatus
  homeStation: string
  lat: number | null
  lon: number | null
  crew: number
  odometerKm: number
  updatedAt: string
}

export type FacilityKind = 'hospital' | 'fire-station' | 'police-station'

export type FacilityRecord = {
  id: string
  name: string
  kind: FacilityKind
  lat: number
  lon: number
  phone: string | null
  address: string | null
}

export type AuditRecord = {
  id: string
  actor: string
  actorRole: string | null
  action: string
  detail: string
  createdAt: string
}

export type TrafficMetrics = {
  currentSpeedKph: number
  freeFlowSpeedKph: number
  confidence: number
  roadClosure: boolean
}

export type LiveTrafficResponse = {
  live: boolean
  source: 'tomtom' | 'simulated'
  updatedAt: string
  metrics: TrafficMetrics
  city: { lat: number; lon: number }
}

export type NearbyFacility = {
  facility: FacilityRecord
  distanceKm: number
  bearing: 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW'
}

export type NearbyResponse = {
  origin: LatLon
  filters: FacilityKind[]
  results: NearbyFacility[]
  live: boolean
}

export type LatLon = { lat: number; lon: number }
