import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchRouteEta } from '../utils/format';
import {
  OLA_LIGHT_STYLE_URL,
  createIsolatedMapNode,
  createOlaMapsClient,
  decodePolylineLngLat,
  getFatalOlaMapError,
  isOlaMapsConfigured,
  stripOsmAttribution,
} from '../utils/olaMaps';

const DEFAULT_COORDS = [17.385, 78.4867]; // [lat, lng]
const PLANNED_ROUTE_SOURCE_ID = 'ride-route-source';
const PLANNED_ROUTE_LAYER_ID = 'ride-route-layer';
const LIVE_ROUTE_SOURCE_ID = 'ride-live-route-source';
const LIVE_ROUTE_LAYER_ID = 'ride-live-route-layer';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createPinElement({ bgColor, shadowColor, emoji, size = 30, pulse = false }) {
  const el = document.createElement('div');
  el.style.backgroundColor = bgColor;
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.borderRadius = '50%';
  el.style.border = '3px solid white';
  el.style.boxShadow = `0 0 12px ${shadowColor}`;
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.fontSize = `${Math.round(size * 0.5)}px`;
  el.style.cursor = 'pointer';
  if (pulse) {
    el.style.animation = 'ola-live-pulse 2s infinite';
  }
  el.textContent = emoji;
  return el;
}

function syncMarker(markerRef, olaMaps, map, point, pinConfig, popupHtml) {
  if (!point || point.lat == null || point.lng == null) {
    markerRef.current?.remove();
    markerRef.current = null;
    return;
  }

  if (!markerRef.current) {
    const el = createPinElement(pinConfig);
    const popup = olaMaps
      .addPopup({ offset: [0, -16], closeButton: true, closeOnClick: true })
      .setHTML(popupHtml);
    markerRef.current = olaMaps
      .addMarker({ element: el, anchor: 'center' })
      .setLngLat([point.lng, point.lat])
      .setPopup(popup)
      .addTo(map);
  } else {
    markerRef.current.setLngLat([point.lng, point.lat]);
    markerRef.current.getPopup()?.setHTML(popupHtml);
  }
}

export default function RideMap({
  source,
  dest,
  pickup,
  live,
  polyline,
  livePolyline,
  height = '300px',
}) {
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState('');
  const [fallbackPolyline, setFallbackPolyline] = useState(null);
  const mapContainerRef = useRef(null);
  const olaClientRef = useRef(null);
  const mapRef = useRef(null);
  const styleLoadedRef = useRef(false);

  const srcMarkerRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const destMarkerRef = useRef(null);
  const liveMarkerRef = useRef(null);
  const hasFittedBoundsRef = useRef(false);

  const configured = isOlaMapsConfigured();

  // Fetch planned route client-side if backend did not provide a polyline (e.g. older rides)
  useEffect(() => {
    if (polyline || !configured || !source?.lat || !source?.lng || !dest?.lat || !dest?.lng) {
      setFallbackPolyline(null);
      return;
    }

    let cancelled = false;
    fetchRouteEta(source.lat, source.lng, dest.lat, dest.lng).then((res) => {
      if (!cancelled && res?.polyline) {
        setFallbackPolyline(res.polyline);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [polyline, configured, source?.lat, source?.lng, dest?.lat, dest?.lng]);

  const effectivePlannedPolyline = polyline || fallbackPolyline;

  const plannedRoute = useMemo(
    () => (effectivePlannedPolyline ? decodePolylineLngLat(effectivePlannedPolyline) : []),
    [effectivePlannedPolyline]
  );

  const liveRoute = useMemo(
    () => (livePolyline ? decodePolylineLngLat(livePolyline) : []),
    [livePolyline]
  );

  const plannedRouteRef = useRef(plannedRoute);
  plannedRouteRef.current = plannedRoute;

  const liveRouteRef = useRef(liveRoute);
  liveRouteRef.current = liveRoute;

  const initialCenter = live
    ? [live.lng, live.lat]
    : source
      ? [source.lng, source.lat]
      : dest
        ? [dest.lng, dest.lat]
        : [DEFAULT_COORDS[1], DEFAULT_COORDS[0]];

  // Initialize Ola Maps instance once (isolated DOM node prevents React StrictMode collisions)
  useEffect(() => {
    const parentEl = mapContainerRef.current;
    if (!configured || !parentEl) return;

    let disposed = false;
    styleLoadedRef.current = false;
    hasFittedBoundsRef.current = false;
    setMapError('');

    const mapEl = createIsolatedMapNode(parentEl);
    const olaMaps = createOlaMapsClient();
    olaClientRef.current = olaMaps;
    let resizeObserver = null;

    (async () => {
      try {
        const map = await olaMaps.init({
          style: OLA_LIGHT_STYLE_URL,
          container: mapEl,
          center: initialCenter,
          zoom: 12,
        });
        if (disposed) {
          map?.remove();
          mapEl.remove();
          return;
        }
        mapRef.current = map;
        stripOsmAttribution(mapEl);

        try {
          const nav = olaMaps.addNavigationControls({ showCompass: false });
          map.addControl(nav, 'top-right');
        } catch {
          // Optional navigation control
        }

        const handleLoad = () => {
          if (disposed) return;
          styleLoadedRef.current = true;
          setMapError('');
          stripOsmAttribution(mapEl);
          map.resize();
          applyRouteLayers(map, plannedRouteRef.current, liveRouteRef.current);
        };

        if (map.isStyleLoaded()) {
          handleLoad();
        } else {
          map.once('load', handleLoad);
        }

        requestAnimationFrame(() => {
          if (!disposed) map.resize();
        });

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            if (!disposed) map.resize();
          });
          resizeObserver.observe(parentEl);
        }

        map.on('error', (err) => {
          console.warn('Ola Maps error:', err?.error || err);
          if (disposed) return;
          const fatalMsg = getFatalOlaMapError(err);
          if (fatalMsg) {
            setMapError(fatalMsg);
          }
        });

        setMapReady(true);
      } catch (err) {
        console.error('Failed to initialize Ola Maps:', err);
        if (!disposed) {
          setMapError(err?.message || 'Failed to initialize Ola Maps.');
        }
      }
    })();

    return () => {
      disposed = true;
      styleLoadedRef.current = false;
      setMapReady(false);
      resizeObserver?.disconnect();
      srcMarkerRef.current?.remove();
      pickupMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      liveMarkerRef.current?.remove();
      srcMarkerRef.current = null;
      pickupMarkerRef.current = null;
      destMarkerRef.current = null;
      liveMarkerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      mapEl.remove();
    };
  }, [configured]);

  // Sync markers whenever coordinates or labels change
  useEffect(() => {
    const map = mapRef.current;
    const olaMaps = olaClientRef.current;
    if (!mapReady || !map || !olaMaps) return;

    syncMarker(
      srcMarkerRef,
      olaMaps,
      map,
      source,
      { bgColor: '#2563eb', shadowColor: 'rgba(37,99,235,0.6)', emoji: '📍', size: 30 },
      `<strong>Start:</strong> ${escapeHtml(source?.name || 'Origin')}`
    );

    syncMarker(
      pickupMarkerRef,
      olaMaps,
      map,
      pickup,
      { bgColor: '#7c3aed', shadowColor: 'rgba(124,58,237,0.6)', emoji: '🙋', size: 30 },
      `<strong>Pickup:</strong> ${escapeHtml(pickup?.name || 'Passenger Pickup')}`
    );

    syncMarker(
      destMarkerRef,
      olaMaps,
      map,
      dest,
      { bgColor: '#dc2626', shadowColor: 'rgba(220,38,38,0.6)', emoji: '🏁', size: 32 },
      `<strong>Destination:</strong> ${escapeHtml(dest?.name || 'Final Destination')}`
    );

    syncMarker(
      liveMarkerRef,
      olaMaps,
      map,
      live,
      {
        bgColor: '#059669',
        shadowColor: 'rgba(5,150,105,0.8)',
        emoji: '🚗',
        size: 34,
        pulse: true,
      },
      '<strong>🚗 Live Vehicle Location</strong>'
    );
  }, [
    mapReady,
    source?.lat,
    source?.lng,
    source?.name,
    pickup?.lat,
    pickup?.lng,
    pickup?.name,
    dest?.lat,
    dest?.lng,
    dest?.name,
    live?.lat,
    live?.lng,
  ]);

  // Follow live vehicle position smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !live?.lat || !live?.lng) return;
    map.easeTo({ center: [live.lng, live.lat], duration: 600 });
  }, [mapReady, live?.lat, live?.lng]);

  // Sync planned + live route polylines & fit initial bounds
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;

    if (styleLoadedRef.current || map.isStyleLoaded()) {
      styleLoadedRef.current = true;
      applyRouteLayers(map, plannedRoute, liveRoute);
    }

    if (!hasFittedBoundsRef.current && !live) {
      const points = [
        ...plannedRoute,
        ...liveRoute,
        ...(source?.lat != null && source?.lng != null ? [[source.lng, source.lat]] : []),
        ...(pickup?.lat != null && pickup?.lng != null ? [[pickup.lng, pickup.lat]] : []),
        ...(dest?.lat != null && dest?.lng != null ? [[dest.lng, dest.lat]] : []),
      ];
      if (points.length >= 2) {
        let minLng = points[0][0];
        let maxLng = points[0][0];
        let minLat = points[0][1];
        let maxLat = points[0][1];
        for (const [lng, lat] of points) {
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        if (minLng !== maxLng || minLat !== maxLat) {
          map.fitBounds(
            [
              [minLng, minLat],
              [maxLng, maxLat],
            ],
            { padding: 48, maxZoom: 14, duration: 400 }
          );
          hasFittedBoundsRef.current = true;
        }
      }
    }
  }, [
    mapReady,
    plannedRoute,
    liveRoute,
    source?.lat,
    source?.lng,
    pickup?.lat,
    pickup?.lng,
    dest?.lat,
    dest?.lng,
    live,
  ]);

  return (
    <div
      style={{ height }}
      className="overflow-hidden rounded-lg border border-slate-200 shadow-inner relative bg-slate-100"
    >
      {configured ? (
        <>
          <div ref={mapContainerRef} className="h-full w-full" />
          {mapError && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-100/95 p-4 text-center text-sm text-red-600">
              {mapError}
            </div>
          )}
        </>
      ) : (
        <div className="flex h-full w-full items-center justify-center p-4 text-center text-sm text-slate-500">
          Configure <code className="mx-1 rounded bg-slate-200 px-1.5 py-0.5">VITE_OLA_MAPS_API_KEY</code> in{' '}
          <code className="mx-1 rounded bg-slate-200 px-1.5 py-0.5">frontend/.env</code> to display Ola Maps.
        </div>
      )}
    </div>
  );
}

function upsertLineLayer(map, sourceId, layerId, coordinates, paint, dashed = false) {
  const geojson = {
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates,
    },
  };

  const existingSource = map.getSource(sourceId);
  if (existingSource) {
    existingSource.setData(geojson);
    if (map.getLayer(layerId)) {
      map.setPaintProperty(layerId, 'line-color', paint['line-color']);
      map.setPaintProperty(layerId, 'line-width', paint['line-width']);
      map.setPaintProperty(layerId, 'line-opacity', paint['line-opacity']);
      map.setPaintProperty(layerId, 'line-dasharray', dashed ? [2, 2] : undefined);
    }
    return;
  }

  if (coordinates.length === 0) return;

  map.addSource(sourceId, {
    type: 'geojson',
    data: geojson,
  });

  map.addLayer({
    id: layerId,
    type: 'line',
    source: sourceId,
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: dashed ? { ...paint, 'line-dasharray': [2, 2] } : paint,
  });
}

function applyRouteLayers(map, plannedCoordinates, liveCoordinates) {
  const hasLiveRoute = liveCoordinates.length > 0;

  upsertLineLayer(
    map,
    PLANNED_ROUTE_SOURCE_ID,
    PLANNED_ROUTE_LAYER_ID,
    plannedCoordinates,
    hasLiveRoute
      ? { 'line-color': '#64748b', 'line-width': 4, 'line-opacity': 0.6 }
      : { 'line-color': '#059669', 'line-width': 5, 'line-opacity': 0.85 },
    hasLiveRoute
  );

  upsertLineLayer(
    map,
    LIVE_ROUTE_SOURCE_ID,
    LIVE_ROUTE_LAYER_ID,
    liveCoordinates,
    { 'line-color': '#059669', 'line-width': 5, 'line-opacity': 0.95 },
    false
  );
}
