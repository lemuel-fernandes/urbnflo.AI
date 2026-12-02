/**
 * One place that loads the live city state for AI features.
 *
 * It reads PostgreSQL when available. If the database is unreachable, only the
 * static junction and facility configuration is available: incidents and fleet
 * are reported as empty instead of inventing operational data.
 */
import { db, ensureDatabase } from '@/lib/db'
import { facility as facilityTable, incident as incidentTable, junction as junctionTable, vehicle as vehicleTable } from '@/lib/db/schema'
import { toFacility, toIncident, toJunction } from '@/lib/serialize'
import { FACILITIES, JUNCTIONS } from '@/lib/city-data'
import type { FacilityRecord } from '@/lib/types'
import { fetchTrafficFlow, hasTomTom, simulatedTrafficFlow } from '@/lib/services'
import type { IncidentSnapshot, JunctionSnapshot } from '@/lib/ml/predict'

export type CityIncident = IncidentSnapshot & {
  title: string
  description?: string
  address?: string | null
  kind?: string
}

export type CityState = {
  junctions: JunctionSnapshot[]
  incidents: CityIncident[]
  facilities: FacilityRecord[]
  fleet: {
    total: number
    available: number
    enRoute: number
    maintenance: number
    ambulances: number
    fireEngines: number
    patrol: number
    crewOnDuty: number
  }
  source: 'database' | 'catalog'
  warning?: string
}

function catalogState(warning?: string): CityState {
  return {
    junctions: JUNCTIONS.map((junction) => ({
      ...junction,
      mode: 'adaptive',
      status: 'online',
      queueMeters: 0,
    })),
    incidents: [],
    facilities: FACILITIES.map((facility) => ({ ...facility })),
    fleet: {
      total: 0,
      available: 0,
      enRoute: 0,
      maintenance: 0,
      ambulances: 0,
      fireEngines: 0,
      patrol: 0,
      crewOnDuty: 0,
    },
    source: 'catalog',
    warning,
  }
}

export async function loadCityState(): Promise<CityState> {
  try {
    await ensureDatabase()
    const [junctionRows, incidentRows, facilityRows, vehicleRows] = await Promise.all([
      db.select().from(junctionTable),
      db.select().from(incidentTable),
      db.select().from(facilityTable),
      db.select().from(vehicleTable),
    ])
    const junctions = junctionRows.map(toJunction)
    const incidents = incidentRows.map(toIncident)
    return {
      junctions: junctions.map((junction) => ({
        id: junction.id,
        name: junction.name,
        lat: junction.lat,
        lon: junction.lon,
        mode: junction.mode,
        status: junction.status,
        queueMeters: junction.queueMeters,
      })),
      incidents: incidents.map((incident) => ({
        id: incident.id,
        lat: incident.lat,
        lon: incident.lon,
        severity: incident.severity,
        status: incident.status,
        title: incident.title,
        description: incident.description,
        address: incident.address,
        kind: incident.kind,
      })),
      facilities: facilityRows.map(toFacility),
      fleet: {
        total: vehicleRows.length,
        available: vehicleRows.filter((vehicle) => vehicle.status === 'available').length,
        enRoute: vehicleRows.filter((vehicle) => vehicle.status === 'en-route').length,
        maintenance: vehicleRows.filter((vehicle) => vehicle.status === 'maintenance').length,
        ambulances: vehicleRows.filter((vehicle) => vehicle.type === 'ambulance').length,
        fireEngines: vehicleRows.filter((vehicle) => vehicle.type === 'fire-engine').length,
        patrol: vehicleRows.filter((vehicle) => vehicle.type === 'patrol').length,
        crewOnDuty: vehicleRows.filter((vehicle) => vehicle.status !== 'maintenance').reduce((sum, vehicle) => sum + vehicle.crew, 0),
      },
      source: 'database',
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'database unavailable'
    return catalogState(
      `PostgreSQL unreachable (${message}). Showing junction and facility configuration only; incidents and fleet are unavailable.`,
    )
  }
}

/** City-wide congestion index 0..1 (TomTom when keyed, otherwise simulated). */
export async function cityFlowIndex(point = { lat: 12.9352, lon: 77.6412 }): Promise<{ index: number | null; live: boolean; source: string; speedKph: number | null; freeFlowKph: number | null }> {
  try {
    const flow = hasTomTom() ? await fetchTrafficFlow(point) : simulatedTrafficFlow()
    if (!flow || flow.freeFlowSpeedKph <= 0) {
      return { index: null, live: false, source: 'none', speedKph: null, freeFlowKph: null }
    }
    return {
      index: Math.min(1, Math.max(0, 1 - flow.currentSpeedKph / flow.freeFlowSpeedKph)),
      live: flow.live,
      source: flow.live ? 'tomtom' : 'simulated',
      speedKph: flow.currentSpeedKph,
      freeFlowKph: flow.freeFlowSpeedKph,
    }
  } catch {
    return { index: null, live: false, source: 'none', speedKph: null, freeFlowKph: null }
  }
}
