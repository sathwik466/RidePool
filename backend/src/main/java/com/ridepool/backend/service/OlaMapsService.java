package com.ridepool.backend.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class OlaMapsService {

    private static final String PLACEHOLDER_KEY = "your_ola_maps_api_key_here";

    private final RestTemplate restTemplate;

    @Value("${ola.maps.base-url:https://api.olamaps.io}")
    private String olaMapsBaseUrl;

    @Value("${ola.maps.api-key:}")
    private String olaMapsApiKey;

    public record RouteResult(double distanceKm, String polyline) {}

    @SuppressWarnings("unchecked")
    public RouteResult getRoute(double srcLat, double srcLng, double destLat, double destLng) {
        if (olaMapsApiKey == null || olaMapsApiKey.isBlank() || PLACEHOLDER_KEY.equals(olaMapsApiKey.trim())) {
            log.warn("OLA_MAPS_API_KEY is not configured; falling back to Haversine distance estimate");
            return fallbackRoute(srcLat, srcLng, destLat, destLng);
        }

        String origin = String.format(Locale.US, "%f,%f", srcLat, srcLng);
        String destination = String.format(Locale.US, "%f,%f", destLat, destLng);

        String url = UriComponentsBuilder.fromHttpUrl(olaMapsBaseUrl)
                .path("/routing/v1/directions")
                .queryParam("origin", origin)
                .queryParam("destination", destination)
                .queryParam("overview", "full")
                .queryParam("api_key", olaMapsApiKey.trim())
                .toUriString();

        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set("X-Request-Id", UUID.randomUUID().toString());
            HttpEntity<Void> requestEntity = new HttpEntity<>(headers);

            Map<String, Object> response = restTemplate.postForObject(url, requestEntity, Map.class);
            if (response == null) {
                log.warn("Empty response from Ola Maps directions API; falling back to Haversine");
                return fallbackRoute(srcLat, srcLng, destLat, destLng);
            }

            List<Map<String, Object>> routes = (List<Map<String, Object>>) response.get("routes");
            if (routes == null || routes.isEmpty()) {
                log.warn("No routes returned by Ola Maps directions API; falling back to Haversine");
                return fallbackRoute(srcLat, srcLng, destLat, destLng);
            }

            Map<String, Object> route = routes.get(0);
            Double meters = extractDistanceMeters(route);
            if (meters == null) {
                log.warn("Missing distance in Ola Maps directions response; falling back to Haversine");
                return fallbackRoute(srcLat, srcLng, destLat, destLng);
            }

            String polyline = extractPolyline(route);
            return new RouteResult(meters / 1000.0, polyline);
        } catch (Exception ex) {
            log.warn("Ola Maps directions request failed ({}); falling back to Haversine", ex.getMessage());
            return fallbackRoute(srcLat, srcLng, destLat, destLng);
        }
    }

    private RouteResult fallbackRoute(double srcLat, double srcLng, double destLat, double destLng) {
        double roadKm = Math.max(0.5, haversineKm(srcLat, srcLng, destLat, destLng) * 1.3);
        return new RouteResult(roadKm, null);
    }

    @SuppressWarnings("unchecked")
    private Double extractDistanceMeters(Map<String, Object> route) {
        Double direct = extractNumericValue(route.get("distance"));
        if (direct != null) {
            return direct;
        }
        Object legsObj = route.get("legs");
        if (legsObj instanceof List<?> legs && !legs.isEmpty() && legs.get(0) instanceof Map<?, ?> firstLeg) {
            return extractNumericValue(((Map<String, Object>) firstLeg).get("distance"));
        }
        return null;
    }

    private Double extractNumericValue(Object value) {
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        if (value instanceof Map<?, ?> map) {
            Object nested = map.get("value");
            if (nested instanceof Number number) {
                return number.doubleValue();
            }
        }
        return null;
    }

    private String extractPolyline(Map<String, Object> route) {
        Object overviewPolyline = route.get("overview_polyline");
        if (overviewPolyline instanceof String str) {
            return str;
        }
        if (overviewPolyline instanceof Map<?, ?> map && map.get("points") instanceof String pts) {
            return pts;
        }
        Object geometry = route.get("geometry");
        if (geometry instanceof String str) {
            return str;
        }
        return null;
    }

    public static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        final int earthRadiusKm = 6371;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
}
