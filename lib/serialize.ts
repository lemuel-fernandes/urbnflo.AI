import type { InferSelectModel } from 'drizzle-orm'
import { db } from '@/lib/db'
import { auditLog, facility, incident, junction, vehicle } from '@/lib/db/schema'
import type { AuditRecord, FacilityRecord, IncidentRecord, JunctionRecord, VehicleRecord } from '@/lib/types'

type IncidentRow = InferSelectModel<typeof incident>
type JunctionRow = InferSelectModel<typeof junction>
type VehicleRow = InferSelectModel<typeof vehicle>
type FacilityRow = InferSelectModel<typeof facility>
type AuditRow = InferSelectModel<typeof auditLog>

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : new Date().toISOString())

export function toIncident(row: IncidentRow): IncidentRecord {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    kind: row.kind as IncidentRecord['kind'],
    severity: row.severity as IncidentRecord['severity'],
    status: row.status as IncidentRecord['status'],
    lat: row.lat,
    lon: row.lon,
    address: row.address,
    reportedByName: row.reportedByName,
    assignee: row.assignee,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

export function toJunction(row: JunctionRow): JunctionRecord {
  return {
    id: row.id,
    name: row.name,
    lat: row.lat,
    lon: row.lon,
    mode: row.mode as JunctionRecord['mode'],
    status: row.status as JunctionRecord['status'],
    queueMeters: row.queueMeters,
    updatedAt: iso(row.updatedAt),
  }
}

export function toVehicle(row: VehicleRow): VehicleRecord {
  return {
    id: row.id,
    callsign: row.callsign,
    type: row.type as VehicleRecord['type'],
    status: row.status as VehicleRecord['status'],
    homeStation: row.homeStation,
    lat: row.lat,
    lon: row.lon,
    crew: row.crew,
    odometerKm: row.odometerKm,
    updatedAt: iso(row.updatedAt),
  }
}

export function toFacility(row: FacilityRow): FacilityRecord {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as FacilityRecord['kind'],
    lat: row.lat,
    lon: row.lon,
    phone: row.phone,
    address: row.address,
  }
}

export function toAudit(row: AuditRow): AuditRecord {
  return {
    id: row.id,
    actor: row.actor,
    actorRole: row.actorRole,
    action: row.action,
    detail: row.detail,
    createdAt: iso(row.createdAt),
  }
}

/** Convenience re-export so route handlers can `import { tables } from '@/lib/serialize'`. */
export const tables = { db, auditLog, facility, incident, junction, vehicle }
