import { useEffect, useRef, useState } from 'react';
import { geocodeSearch, reverseGeocode } from '../utils/format';
import {
  OLA_LIGHT_STYLE_URL,
  createIsolatedMapNode,
  createOlaMapsClient,
  getFatalOlaMapError,
  isOlaMapsConfigured,
  stripOsmAttribution,
} from '../utils/olaMaps';
import { MapPin, Search, Navigation, Loader2 } from 'lucide-react';

const DEFAULT_COORDS = [17.385, 78.4867]; // [lat, lng]

export default function LocationPicker({
  label,
  value,
  onChange,
  defaultCenter,
  allowCurrentLocation = true,
}) {
  const [query, setQuery] = useState(value?.name || '');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState('');

  const mapContainerRef = useRef(null);
  const olaClientRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const pickFromMapRef = useRef(null);

  const configured = isOlaMapsConfigured();

  // Sync query input if value changed externally
  useEffect(() => {
    if (value?.name && value.name !== query) {
      setQuery(value.name);
    }
  }, [value?.name]);

  const centerLat = value?.lat ?? defaultCenter?.[0] ?? DEFAULT_COORDS[0];
  const centerLng = value?.lng ?? defaultCenter?.[1] ?? DEFAULT_COORDS[1];

  useEffect(() => {
    if (!query.trim() || query === value?.name) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const items = await geocodeSearch(query);
        setResults(items);
      } finally {
        setSearching(false);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [query, value?.name]);

  const pickFromMap = async (lat, lng) => {
    try {
      const name = await reverseGeocode(lat, lng);
      onChange({ name, lat, lng });
      setQuery(name);
    } catch {
      const fallback = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      onChange({ name: fallback, lat, lng });
      setQuery(fallback);
    }
  };

  pickFromMapRef.current = pickFromMap;

  // Initialize Ola Maps instance once (isolated DOM node prevents React StrictMode collisions)
  useEffect(() => {
    const parentEl = mapContainerRef.current;
    if (!configured || !parentEl) return;

    let disposed = false;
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
          center: [centerLng, centerLat],
          zoom: 13,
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

        const markLoaded = () => {
          if (disposed) return;
          setMapError('');
          stripOsmAttribution(mapEl);
          map.resize();
        };

        if (map.isStyleLoaded()) {
          markLoaded();
        } else {
          map.once('load', markLoaded);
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

        map.on('click', (e) => {
          if (e?.lngLat) {
            pickFromMapRef.current?.(e.lngLat.lat, e.lngLat.lng);
          }
        });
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
      setMapReady(false);
      resizeObserver?.disconnect();
      markerRef.current?.remove();
      markerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      mapEl.remove();
    };
  }, [configured]);

  // Sync marker & viewport when value or defaultCenter changes
  useEffect(() => {
    const map = mapRef.current;
    const olaMaps = olaClientRef.current;
    if (!mapReady || !map || !olaMaps) return;

    if (value?.lat != null && value?.lng != null) {
      if (!markerRef.current) {
        markerRef.current = olaMaps
          .addMarker({ color: '#059669', anchor: 'bottom' })
          .setLngLat([value.lng, value.lat])
          .addTo(map);
      } else {
        markerRef.current.setLngLat([value.lng, value.lat]);
      }
      map.flyTo({ center: [value.lng, value.lat], zoom: 14, essential: true });
    } else {
      markerRef.current?.remove();
      markerRef.current = null;
      if (defaultCenter?.[0] != null && defaultCenter?.[1] != null) {
        map.flyTo({
          center: [defaultCenter[1], defaultCenter[0]],
          zoom: 13,
          essential: true,
        });
      }
    }
  }, [mapReady, value?.lat, value?.lng, defaultCenter?.[0], defaultCenter?.[1]]);

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        try {
          const name = await reverseGeocode(lat, lng);
          onChange({ name, lat, lng });
          setQuery(name);
        } catch {
          const fallback = `Current Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
          onChange({ name: fallback, lat, lng });
          setQuery(fallback);
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        alert('Could not get current location: ' + err.message);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="label mb-0">{label}</label>
        {allowCurrentLocation && (
          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={locating}
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700 disabled:opacity-60 transition-colors"
            title="Use current GPS position"
          >
            {locating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Navigation className="h-3.5 w-3.5" />
            )}
            {locating ? 'Locating...' : 'Use Current Location'}
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <input
          className="input pl-9"
          placeholder={`Search ${label?.toLowerCase() || 'place'}...`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {results.length > 0 && (
          <ul className="absolute z-20 mt-1 max-h-40 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
            {results.map((r) => (
              <li key={`${r.lat}-${r.lng}-${r.name}`}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-brand-50"
                  onClick={() => {
                    onChange(r);
                    setQuery(r.name);
                    setResults([]);
                  }}
                >
                  {r.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {value && (
        <p className="flex items-center gap-1 text-xs text-slate-500 truncate">
          <MapPin className="h-3.5 w-3.5 flex-shrink-0 text-brand-600" />
          <span className="truncate">{value.name}</span>
        </p>
      )}

      <div className="relative h-48 overflow-hidden rounded-lg border border-slate-200 shadow-inner bg-slate-100">
        {configured ? (
          <>
            <div ref={mapContainerRef} className="h-full w-full" />
            {mapError && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-100/95 p-4 text-center text-xs text-red-600">
                {mapError}
              </div>
            )}
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-slate-500">
            Configure <code className="mx-1 rounded bg-slate-200 px-1 py-0.5">VITE_OLA_MAPS_API_KEY</code> in{' '}
            <code className="mx-1 rounded bg-slate-200 px-1 py-0.5">frontend/.env</code> to load Ola Maps.
          </div>
        )}
      </div>
      {searching && <p className="text-xs text-slate-400">Searching...</p>}
    </div>
  );
}
