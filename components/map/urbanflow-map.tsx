'use client'

import { useEffect, useRef } from 'react'
import {
  AttributionControl,
  GeoJSONSource,
  LngLatBounds,
  Map as MLMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'

// Serve MapLibre's worker ourselves. The bundler does not emit the worker
// chunk, so GeoJSON sources (heatmap, routes, live path) silently never load.
// The worker and its shared chunk are committed under public/maplibre/.
if (typeof window !== 'undefined') setWorkerUrl('/maplibre/maplibre-gl-worker.mjs')

export type MapMarker = {
  id: string
  lng: number
  lat: number
  color: string
  label: string
  kind?: string
  /** Optional HTML appended to the popup (contact details, call buttons…). */
  popupHtml?: string
}

export type MapRoute = {
  geometry: [number, number][]
  color?: string
}

/** Secondary comparison route, drawn dashed underneath the main route. */
export type MapRouteAlternative = {
  geometry: [number, number][]
  color?: string
}

/** Weighted point for the congestion heatmap layer (weight 0..1). */
export type MapHeatPoint = {
  lat: number
  lon: number
  weight: number
}

type Props = {
  markers?: MapMarker[]
  /** Optional heatmap layer drawn under routes and markers. */
  heat?: MapHeatPoint[]
  heatLegend?: boolean
  route?: MapRoute | null
  /** Comparison route drawn dashed (e.g. the shortest-distance alternative). */
  altRoute?: MapRouteAlternative | null
  userLocation?: { lat: number; lon: number; heading?: number | null } | null
  /** Portion of the route already traveled: drawn solid white under the marker. */
  traveledGeometry?: [number, number][] | null
  center?: { lat: number; lon: number }
  zoom?: number
  heading?: string
  subheading?: string
  className?: string
}

/** Free OSM raster style: no token required. */
const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
}

export function UrbanFlowMap({
  markers = [],
  heat = [],
  heatLegend = false,
  route = null,
  altRoute = null,
  userLocation = null,
  traveledGeometry = null,
  center,
  zoom = 11.2,
  heading,
  subheading,
  className = 'h-[420px] min-h-[420px]',
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const markersRef = useRef<Marker[]>([])
  const heatSourceRef = useRef<GeoJSONSource | null>(null)
  const routeSourceRef = useRef<GeoJSONSource | null>(null)
  const altRouteSourceRef = useRef<GeoJSONSource | null>(null)
  const traveledSourceRef = useRef<GeoJSONSource | null>(null)
  const userMarkerRef = useRef<Marker | null>(null)
  const lastFitKeyRef = useRef<string>('')
  const lastUserRef = useRef<{ lat: number; lon: number; heading?: number | null } | null>(null)
  // Set once the sources/layers above exist. `isStyleLoaded()` is not usable
  // for this: it goes false while sources and layers are still being added,
  // which made the first sync bail and no later load event ever fire.
  const readyRef = useRef(false)
  const latestRef = useRef({ markers, heat, route, altRoute, userLocation, traveledGeometry, center, zoom })
  latestRef.current = { markers, heat, route, altRoute, userLocation, traveledGeometry, center, zoom }

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const initial = latestRef.current

    const map = new MLMap({
      style: STYLE,
      container: containerRef.current,
      center: [initial.center?.lon ?? 77.6412, initial.center?.lat ?? 12.9352],
      zoom: initial.zoom,
      attributionControl: false,
    })
    mapRef.current = map
    map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right')
    map.addControl(new AttributionControl({ compact: true }), 'bottom-left')

    map.on('load', () => {
      // Congestion heatmap (digital twin) sits below the route geometry.
      map.addSource('urbanflow-heat', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      heatSourceRef.current = map.getSource('urbanflow-heat') as GeoJSONSource
      map.addLayer({
        id: 'urbanflow-heat-layer',
        type: 'heatmap',
        source: 'urbanflow-heat',
        paint: {
          'heatmap-weight': ['get', 'weight'],
          'heatmap-intensity': 1.5,
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 8, 16, 11, 34, 14, 62],
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0, 'rgba(0,0,0,0)',
            0.15, 'rgba(66,214,160,0.35)',
            0.35, 'rgba(56,189,248,0.5)',
            0.55, 'rgba(246,185,76,0.65)',
            0.75, 'rgba(251,91,85,0.8)',
            1, 'rgba(251,91,85,0.95)',
          ],
          'heatmap-opacity': 0.8,
        },
      })

      map.addSource('urbanflow-alt-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      altRouteSourceRef.current = map.getSource('urbanflow-alt-route') as GeoJSONSource
      map.addLayer({
        id: 'urbanflow-alt-route-line',
        type: 'line',
        source: 'urbanflow-alt-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#38bdf8', 'line-width': 4, 'line-opacity': 0.75, 'line-dasharray': [1.5, 1.5] },
      })
      map.addSource('urbanflow-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      routeSourceRef.current = map.getSource('urbanflow-route') as GeoJSONSource
      map.addLayer({
        id: 'urbanflow-route-line',
        type: 'line',
        source: 'urbanflow-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#42d6a0', 'line-width': 5, 'line-opacity': 0.95 },
      })
      // Traveled portion of the route during live navigation (white, on top).
      map.addSource('urbanflow-traveled', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      traveledSourceRef.current = map.getSource('urbanflow-traveled') as GeoJSONSource
      map.addLayer({
        id: 'urbanflow-traveled-line',
        type: 'line',
        source: 'urbanflow-traveled',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-opacity': 0.9 },
      })
      readyRef.current = true
      sync()
    })

    return () => {
      map.remove()
      readyRef.current = false
      mapRef.current = null
      heatSourceRef.current = null
      routeSourceRef.current = null
      altRouteSourceRef.current = null
      traveledSourceRef.current = null
      userMarkerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep markers / route / user location in sync without recreating the map.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (readyRef.current) sync()
    else map.once('load', sync)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markers, heat, route, altRoute, userLocation, traveledGeometry])

  function sync() {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const current = latestRef.current

    // Congestion heatmap points (weight 0..1).
    if (heatSourceRef.current) {
      heatSourceRef.current.setData({
        type: 'FeatureCollection',
        features: current.heat
          .filter((point) => point.weight > 0)
          .map((point) => ({
            type: 'Feature' as const,
            properties: { weight: Math.max(0, Math.min(1, point.weight)) },
            geometry: { type: 'Point' as const, coordinates: [point.lon, point.lat] },
          })),
      })
    }

    // Alt (comparison) route: dashed, drawn first so the main route sits on top.
    if (altRouteSourceRef.current) {
      const altFeature =
        current.altRoute && current.altRoute.geometry.length > 1
          ? { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: current.altRoute.geometry } }
          : null
      altRouteSourceRef.current.setData(altFeature ? { type: 'FeatureCollection', features: [altFeature] } : { type: 'FeatureCollection', features: [] })
      if (altFeature) {
        map.setPaintProperty('urbanflow-alt-route-line', 'line-color', current.altRoute?.color ?? '#38bdf8')
      }
    }

    // Route
    if (routeSourceRef.current) {
      const feature =
        current.route && current.route.geometry.length > 1
          ? { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: current.route.geometry } }
          : null
      routeSourceRef.current.setData(feature ? { type: 'FeatureCollection', features: [feature] } : { type: 'FeatureCollection', features: [] })
      if (feature) {
        map.setPaintProperty('urbanflow-route-line', 'line-color', current.route?.color ?? '#42d6a0')
      }
    }

    // Traveled path (live navigation progress)
    if (traveledSourceRef.current) {
      const traveled =
        current.traveledGeometry && current.traveledGeometry.length > 1
          ? { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: current.traveledGeometry } }
          : null
      traveledSourceRef.current.setData(traveled ? { type: 'FeatureCollection', features: [traveled] } : { type: 'FeatureCollection', features: [] })
    }

    // Markers
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []
    for (const marker of current.markers) {
      const el = document.createElement('div')
      el.className = 'urbanflow-map-marker'
      el.style.background = marker.color
      el.setAttribute('aria-label', marker.label)
      el.title = marker.label
      const popup = new Popup({ offset: 14, maxWidth: '260px' })
      if (marker.popupHtml) {
        popup.setHTML(`<div class="uf-popup"><strong>${escapeHtml(marker.label)}</strong>${marker.popupHtml}</div>`)
      } else {
        popup.setText(marker.label)
      }
      markersRef.current.push(
        new Marker({ element: el })
          .setLngLat([marker.lng, marker.lat])
          .setPopup(popup)
          .addTo(map),
      )
    }

    // User location
    if (current.userLocation) {
      if (!userMarkerRef.current) {
        const el = document.createElement('div')
        el.className = 'urbanflow-map-marker urbanflow-map-marker-user'
        el.setAttribute('aria-label', 'Your location')
        userMarkerRef.current = new Marker({ element: el }).setLngLat([current.userLocation.lon, current.userLocation.lat]).addTo(map)
      } else {
        userMarkerRef.current.setLngLat([current.userLocation.lon, current.userLocation.lat])
      }
    }

    // Camera: fit the whole route once when it appears; during live tracking
    // just follow the user instead of re-fitting on every GPS tick.
    const coords: [number, number][] = []
    if (current.route?.geometry) coords.push(...current.route.geometry)
    if (current.altRoute?.geometry) coords.push(...current.altRoute.geometry)
    if (current.userLocation) coords.push([current.userLocation.lon, current.userLocation.lat])
    const routeKey = current.route?.geometry ? `${current.route.geometry.length}:${current.route.geometry[0]?.join()}` : ''
    if (coords.length >= 2 && routeKey !== lastFitKeyRef.current) {
      lastFitKeyRef.current = routeKey
      const bounds = coords.reduce((acc, c) => acc.extend(c), new LngLatBounds(coords[0], coords[0]))
      map.fitBounds(bounds, { padding: 64, maxZoom: 14, duration: 600 })
    } else if (current.userLocation) {
      // Same route, moved user → gently re-center once movement exceeds ~25 m
      // (avoids easing on every identical GPS tick).
      const prev = lastUserRef.current
      const u = current.userLocation
      if (!prev || Math.abs(prev.lat - u.lat) > 2e-4 || Math.abs(prev.lon - u.lon) > 2e-4) {
        lastUserRef.current = u
        map.easeTo({ center: [u.lon, u.lat], duration: 400 })
      }
    }
  }

  return (
    <section className={`overflow-hidden rounded-xl border border-border bg-card ${className ? '' : ''}`}>
      {(heading || subheading) && (
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            {heading && <h2 className="text-sm font-semibold">{heading}</h2>}
            {subheading && <p className="mt-1 text-[10px] text-foreground/35">{subheading}</p>}
          </div>
        </div>
      )}
      <div className="relative">
        <div ref={containerRef} className={`w-full ${className}`} aria-label="Interactive Bangalore traffic map" />
        <div
          className="pointer-events-none absolute bottom-3 left-3 z-10 flex overflow-hidden rounded-md text-[11px] font-semibold shadow-xl"
          aria-label="Traffic severity legend"
        >
          <span className="bg-[#e32626] px-3 py-2 text-foreground">Major delay</span>
          <span className="bg-[#ffd12f] px-3 py-2 text-black">Minor delay</span>
          <span className="bg-[#00c853] px-3 py-2 text-black">No delay</span>
        </div>
        {heatLegend && (
          <div className="pointer-events-none absolute right-3 top-3 z-10 rounded-md border border-border bg-background/85 px-2.5 py-2 text-[10px] shadow-xl backdrop-blur">
            <div className="mb-1 font-semibold text-foreground/70">Congestion probability</div>
            <div
              className="h-1.5 w-32 rounded-full"
              style={{ background: 'linear-gradient(90deg,#42d6a0,#38bdf8,#f6b94c,#fb5b55)' }}
            />
            <div className="mt-0.5 flex justify-between text-foreground/40">
              <span>low</span>
              <span>high</span>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}
