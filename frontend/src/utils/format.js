import {
  OLA_MAPS_BASE_URL,
  createOlaRequestId,
  getOlaMapsApiKey,
  isOlaMapsConfigured,
} from './olaMaps';

// ✅ All times handled in IST (UTC+5:30)

const IST_OFFSET = 5.5 * 60; // 330 minutes

function toISTDate(date) {
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  return new Date(utc + IST_OFFSET * 60000);
}

function padZ(n) {
  return String(n).padStart(2, '0');
}

// For datetime-local input default value
export function toLocalDateTimeInput(iso) {
  const date = iso ? new Date(iso) : new Date();
  const ist = toISTDate(date);
  const year = ist.getFullYear();
  const month = padZ(ist.getMonth() + 1);
  const day = padZ(ist.getDate());
  const hours = padZ(ist.getHours());
  const minutes = padZ(ist.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

// For sending to backend API — IST local time, no UTC conversion
export function toApiDateTime(localValue) {
  // localValue is "2026-06-23T10:00" from datetime-local input (already IST)
  return localValue + ':00'; // append seconds → "2026-06-23T10:00:00"
}

// For displaying date/time to user in IST
export function formatDateTime(iso) {
  const ist = toISTDate(new Date(iso));
  return ist.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

export function formatCurrency(amount) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export async function geocodeSearch(query) {
  if (!query.trim() || !isOlaMapsConfigured()) return [];
  try {
    const apiKey = getOlaMapsApiKey();
    const url = `${OLA_MAPS_BASE_URL}/places/v1/autocomplete?input=${encodeURIComponent(query)}&api_key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      headers: {
        'X-Request-Id': createOlaRequestId(),
      },
    });
    if (!res.ok) {
      console.warn(`Ola Maps autocomplete failed (${res.status} ${res.statusText})`);
      return [];
    }
    const data = await res.json();
    const predictions = Array.isArray(data?.predictions) ? data.predictions : [];
    return predictions
      .filter((item) => item?.geometry?.location?.lat != null && item?.geometry?.location?.lng != null)
      .slice(0, 5)
      .map((item) => ({
        name: item.description || item.structured_formatting?.main_text || 'Selected location',
        lat: Number(item.geometry.location.lat),
        lng: Number(item.geometry.location.lng),
      }));
  } catch (err) {
    console.error('Ola Maps autocomplete error:', err);
    return [];
  }
}

export async function reverseGeocode(lat, lng) {
  if (isOlaMapsConfigured()) {
    try {
      const apiKey = getOlaMapsApiKey();
      const url = `${OLA_MAPS_BASE_URL}/places/v1/reverse-geocode?latlng=${lat},${lng}&api_key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        headers: {
          'X-Request-Id': createOlaRequestId(),
        },
      });
      if (res.ok) {
        const data = await res.json();
        const first = data?.results?.[0];
        if (first?.formatted_address) {
          return first.formatted_address;
        }
        if (first?.name) {
          return first.name;
        }
      }
    } catch (err) {
      console.error('Ola Maps reverse geocoding error:', err);
    }
  }
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function extractMetricValue(metric) {
  if (typeof metric === 'number') return metric;
  if (metric && typeof metric.value === 'number') return metric.value;
  return null;
}

function extractPolyline(route) {
  if (!route) return null;
  if (typeof route.overview_polyline === 'string') return route.overview_polyline;
  if (typeof route.overview_polyline?.points === 'string') return route.overview_polyline.points;
  if (typeof route.geometry === 'string') return route.geometry;
  return null;
}

export async function fetchRouteEta(srcLat, srcLng, destLat, destLng) {
  if (isOlaMapsConfigured()) {
    try {
      const apiKey = getOlaMapsApiKey();
      const url = `${OLA_MAPS_BASE_URL}/routing/v1/directions?origin=${srcLat},${srcLng}&destination=${destLat},${destLng}&overview=full&steps=false&api_key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'X-Request-Id': createOlaRequestId(),
        },
      });
      if (res.ok) {
        const data = await res.json();
        const route = data?.routes?.[0];
        const leg = route?.legs?.[0];
        const distanceMeters = extractMetricValue(route?.distance) ?? extractMetricValue(leg?.distance);
        const durationSeconds = extractMetricValue(route?.duration) ?? extractMetricValue(leg?.duration);
        if (distanceMeters != null && durationSeconds != null) {
          const distanceKm = Number((distanceMeters / 1000).toFixed(1));
          const durationMin = Math.max(1, Math.round(durationSeconds / 60));
          const polyline = extractPolyline(route);
          return { distanceKm, durationMin, polyline };
        }
      }
    } catch (err) {
      console.warn('Ola Maps routing fetch failed, falling back to haversine:', err);
    }
  }

  // Fallback: Haversine with 1.3 road detour factor and 35 km/h average traffic speed
  const straightKm = haversineDistanceKm(srcLat, srcLng, destLat, destLng);
  const roadKm = Number((straightKm * 1.3).toFixed(1));
  const estMin = Math.max(1, Math.round((roadKm / 35) * 60));
  return { distanceKm: roadKm, durationMin: estMin, polyline: null };
}

export function formatEtaTime(durationMin) {
  const arrivalDate = new Date(Date.now() + durationMin * 60000);
  return arrivalDate.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

export function statusColor(status) {
  const map = {
    PENDING: 'bg-amber-100 text-amber-800',
    CONFIRMED: 'bg-blue-100 text-blue-800',
    COMPLETED: 'bg-green-100 text-green-800',
    CANCELLED: 'bg-gray-100 text-gray-700',
    EXPIRED: 'bg-red-100 text-red-800',
    ACTIVE: 'bg-green-100 text-green-800',
    APPROVED: 'bg-green-100 text-green-800',
    REJECTED: 'bg-red-100 text-red-800',
  };
  return map[status] ?? 'bg-gray-100 text-gray-700';
}
