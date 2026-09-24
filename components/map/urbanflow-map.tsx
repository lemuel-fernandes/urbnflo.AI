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
  type StyleSpecification,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'

export type MapMarker = {
  id: string
  lng: number
  lat: number
  color: string
  label: string
  kind?: string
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

type Props = {
  markers?: MapMarker[]
  route?: MapRoute | null
  /** Comparison route drawn dashed (e.g. the shortest-distance alternative). */
  altRoute?: MapRouteAlternative | null
  userLocation?: { lat: number; lon: number } | null
  center?: { lat: number; lon: number }
  zoom?: number
  heading?: string
  subheading?: string
  className?: string
}

/** Free OSM raster style — no token required. */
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
  route = null,
  altRoute = null,
  userLocation = null,
  center,
  zoom = 11.2,
  heading,
  subheading,
  className = 'h-[420px] min-h-[420px]',
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const markersRef = useRef<Marker[]>([])
  const routeSourceRef = useRef<GeoJSONSource | null>(null)
  const altRouteSourceRef = useRef<GeoJSONSource | null>(null)
  const userMarkerRef = useRef<Marker | null>(null)
  const latestRef = useRef({ markers, route, altRoute, userLocation, center, zoom })
  latestRef.current = { markers, route, altRoute, userLocation, center, zoom }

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
      sync()
    })

    return () => {
      map.remove()
      mapRef.current = null
      routeSourceRef.current = null
      altRouteSourceRef.current = null
      userMarkerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep markers / route / user location in sync without recreating the map.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (map.isStyleLoaded()) sync()
    else map.once('load', sync)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markers, route, altRoute, userLocation])

  function sync() {
    const map = mapRef.current
    if (!map || !map.isStyleLoaded()) return
    const current = latestRef.current

    // Alt (comparison) route — dashed, drawn first so the main route sits on top.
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

    // Markers
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []
    for (const marker of current.markers) {
      const el = document.createElement('div')
      el.className = 'urbanflow-map-marker'
      el.style.background = marker.color
      el.setAttribute('aria-label', marker.label)
      el.title = marker.label
      markersRef.current.push(
        new Marker({ element: el })
          .setLngLat([marker.lng, marker.lat])
          .setPopup(new Popup({ offset: 14 }).setText(marker.label))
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

    // Fit bounds when route or several markers exist
    const coords: [number, number][] = []
    if (current.route?.geometry) coords.push(...current.route.geometry)
    if (current.altRoute?.geometry) coords.push(...current.altRoute.geometry)
    if (current.userLocation) coords.push([current.userLocation.lon, current.userLocation.lat])
    if (coords.length >= 2) {
      const bounds = coords.reduce((acc, c) => acc.extend(c), new LngLatBounds(coords[0], coords[0]))
      map.fitBounds(bounds, { padding: 64, maxZoom: 14, duration: 600 })
    }
  }

  return (
    <section className={`overflow-hidden rounded-xl border border-white/[.07] bg-[#0e141b] ${className ? '' : ''}`}>
      {(heading || subheading) && (
        <div className="flex items-center justify-between border-b border-white/[.07] px-4 py-3">
          <div>
            {heading && <h2 className="text-sm font-semibold">{heading}</h2>}
            {subheading && <p className="mt-1 text-[10px] text-white/35">{subheading}</p>}
          </div>
        </div>
      )}
      <div className="relative">
        <div ref={containerRef} className={`w-full ${className}`} aria-label="Interactive Bangalore traffic map" />
        <div
          className="pointer-events-none absolute bottom-3 left-3 z-10 flex overflow-hidden rounded-md text-[11px] font-semibold shadow-xl"
          aria-label="Traffic severity legend"
        >
          <span className="bg-[#e32626] px-3 py-2 text-white">Major delay</span>
          <span className="bg-[#ffd12f] px-3 py-2 text-black">Minor delay</span>
          <span className="bg-[#00c853] px-3 py-2 text-black">No delay</span>
        </div>
      </div>
    </section>
  )
}
