import { OlaMaps, defaultStyleJson } from 'olamaps-web-sdk';

export const OLA_MAPS_BASE_URL = 'https://api.olamaps.io';
export const OLA_LIGHT_STYLE_URL = defaultStyleJson;

const PLACEHOLDER_KEY = 'your_ola_maps_api_key_here';

export function getOlaMapsApiKey() {
  return (import.meta.env.VITE_OLA_MAPS_API_KEY || '').trim();
}

export function isOlaMapsConfigured() {
  const key = getOlaMapsApiKey();
  return Boolean(key) && key !== PLACEHOLDER_KEY;
}

export function createOlaRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ridepool-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createOlaMapsClient() {
  return new OlaMaps({ apiKey: getOlaMapsApiKey() });
}

export function createIsolatedMapNode(parentEl) {
  const el = document.createElement('div');
  el.style.width = '100%';
  el.style.height = '100%';
  parentEl.appendChild(el);
  return el;
}

export function stripOsmAttribution(containerEl) {
  if (!containerEl) return;
  containerEl
    .querySelectorAll('#osm-link, a[href*="openstreetmap.org"]')
    .forEach((node) => node.remove());
}

export function getFatalOlaMapError(err) {
  const status = err?.error?.status;
  const message = err?.error?.message || '';
  if (status === 401 || status === 403) {
    return `Ola Maps authentication failed (${status}). Check VITE_OLA_MAPS_API_KEY in frontend/.env and restart Vite.`;
  }
  if (/webgl/i.test(message)) {
    return 'Map rendering failed (WebGL is unavailable or blocked in this browser).';
  }
  return '';
}

/**
 * Decodes an encoded polyline string (precision 1e5) into GeoJSON [lng, lat] pairs.
 */
export function decodePolylineLngLat(encoded) {
  if (!encoded) return [];
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push([lng / 1e5, lat / 1e5]);
  }
  return points;
}
