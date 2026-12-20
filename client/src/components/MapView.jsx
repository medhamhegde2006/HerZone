import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { decodePolyline } from '../utils/routeHelpers';

const DEFAULT_CENTER = [12.9716, 77.5946]; // Bengaluru fallback when no coordinates set yet

function createBadgeIcon(label, bgColor, borderColor = '#FFFFFF') {
  return L.divIcon({
    className: 'hz-leaflet-pin',
    html: `<div style="width:28px;height:28px;border-radius:50%;background:${bgColor};border:2.5px solid ${borderColor};color:#FFFFFF;font-family:Inter,sans-serif;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(53,35,79,0.32);">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function createLiveGpsIcon() {
  return L.divIcon({
    className: 'hz-leaflet-live-pin',
    html: `<div style="width:20px;height:20px;border-radius:50%;background:#16A36A;border:3px solid #FFFFFF;box-shadow:0 0 0 4px rgba(22,163,106,0.28),0 2px 6px rgba(0,0,0,0.25);"></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    popupAnchor: [0, -10],
  });
}

function FitMapViewport({ origin, destination, liveLocation, pathPoints }) {
  const map = useMap();
  const lastFittedKeyRef = useRef('');

  useEffect(() => {
    const container = map.getContainer();
    const handleResize = () => {
      map.invalidateSize({ animate: false });
    };
    let ro = null;
    if (typeof ResizeObserver !== 'undefined' && container) {
      ro = new ResizeObserver(handleResize);
      ro.observe(container);
    }
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, [map]);

  useEffect(() => {
    const allPts = [];
    if (Array.isArray(pathPoints) && pathPoints.length > 0) {
      allPts.push(...pathPoints);
    }
    if (origin) allPts.push([origin.lat, origin.lng]);
    if (destination) allPts.push([destination.lat, destination.lng]);

    if (allPts.length >= 2) {
      const boundsKey = `${allPts.length}:${origin?.lat ?? ''},${origin?.lng ?? ''}->${
        destination?.lat ?? ''
      },${destination?.lng ?? ''}`;
      if (lastFittedKeyRef.current !== boundsKey) {
        lastFittedKeyRef.current = boundsKey;
        const bounds = L.latLngBounds(allPts);
        if (liveLocation) {
          bounds.extend([liveLocation.lat, liveLocation.lng]);
        }
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
      }
      return;
    }

    if (liveLocation && !origin && !destination) {
      map.setView([liveLocation.lat, liveLocation.lng], Math.max(map.getZoom() || 14, 14), {
        animate: true,
      });
      return;
    }

    if (origin && !destination) {
      const key = `o:${origin.lat},${origin.lng}`;
      if (lastFittedKeyRef.current !== key) {
        lastFittedKeyRef.current = key;
        map.setView([origin.lat, origin.lng], 14, { animate: true });
      }
      return;
    }

    if (destination && !origin) {
      const key = `d:${destination.lat},${destination.lng}`;
      if (lastFittedKeyRef.current !== key) {
        lastFittedKeyRef.current = key;
        map.setView([destination.lat, destination.lng], 14, { animate: true });
      }
    }
  }, [map, origin, destination, liveLocation, pathPoints]);

  return null;
}

export default function MapView({
  origin = null,
  destination = null,
  liveLocation = null,
  liveAccuracyMeters = null,
  routeCoordinates = null,
  routePolyline = null,
  height = 420,
}) {
  const [tilesLoading, setTilesLoading] = useState(true);
  const [tileError, setTileError] = useState(false);

  const originIcon = useMemo(() => createBadgeIcon('A', '#7952B3'), []);
  const destIcon = useMemo(() => createBadgeIcon('B', '#35234F'), []);
  const liveIcon = useMemo(() => createLiveGpsIcon(), []);

  const decodedPolyline = useMemo(() => {
    if (Array.isArray(routeCoordinates) && routeCoordinates.length >= 2) {
      return routeCoordinates;
    }
    if (routePolyline) {
      return decodePolyline(routePolyline);
    }
    return [];
  }, [routeCoordinates, routePolyline]);

  const initialCenter = liveLocation
    ? [liveLocation.lat, liveLocation.lng]
    : origin
      ? [origin.lat, origin.lng]
      : destination
        ? [destination.lat, destination.lng]
        : DEFAULT_CENTER;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {tileError && (
        <div className="hz-alert hz-alert-warning" role="alert">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            OpenStreetMap tiles could not load cleanly (check network access to tile.openstreetmap.org). Coordinate markers and routes remain active.
          </span>
        </div>
      )}

      <div
        className="hz-map-wrapper"
        style={{
          '--hz-map-height': typeof height === 'number' ? `${height}px` : height,
        }}
      >
        {tilesLoading && (
          <div
            style={{
              position: 'absolute',
              top: 10,
              right: 10,
              zIndex: 1001,
              background: 'rgba(255, 255, 255, 0.92)',
              border: '1px solid var(--hz-neutral-90)',
              borderRadius: 999,
              padding: '4px 10px',
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--hz-deep-plum)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Loader2 size={12} />
            <span>Loading map tiles...</span>
          </div>
        )}

        <MapContainer
          center={initialCenter}
          zoom={13}
          scrollWheelZoom
          style={{ width: '100%', height: '100%' }}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{
              loading: () => setTilesLoading(true),
              load: () => {
                setTilesLoading(false);
                setTileError(false);
              },
              tileerror: () => {
                setTilesLoading(false);
                setTileError(true);
              },
            }}
          />

          <FitMapViewport
            origin={origin}
            destination={destination}
            liveLocation={liveLocation}
            pathPoints={decodedPolyline}
          />

          {decodedPolyline.length >= 2 && (
            <Polyline
              positions={decodedPolyline}
              pathOptions={{ color: '#7952B3', weight: 5, opacity: 0.9 }}
            />
          )}

          {origin && (
            <Marker position={[origin.lat, origin.lng]} icon={originIcon}>
              <Popup>
                <strong>Origin</strong>
                <div style={{ fontSize: 12 }}>
                  {origin.lat.toFixed(5)}, {origin.lng.toFixed(5)}
                </div>
              </Popup>
            </Marker>
          )}

          {destination && (
            <Marker position={[destination.lat, destination.lng]} icon={destIcon}>
              <Popup>
                <strong>Destination</strong>
                <div style={{ fontSize: 12 }}>
                  {destination.lat.toFixed(5)}, {destination.lng.toFixed(5)}
                </div>
              </Popup>
            </Marker>
          )}

          {liveLocation && (
            <>
              {liveAccuracyMeters != null && liveAccuracyMeters > 0 && (
                <Circle
                  center={[liveLocation.lat, liveLocation.lng]}
                  radius={Math.min(Number(liveAccuracyMeters), 500)}
                  pathOptions={{
                    color: '#16A36A',
                    fillColor: '#16A36A',
                    fillOpacity: 0.12,
                    weight: 1,
                  }}
                />
              )}
              <Marker position={[liveLocation.lat, liveLocation.lng]} icon={liveIcon} zIndexOffset={500}>
                <Popup>
                  <strong>Current Live Location</strong>
                  <div style={{ fontSize: 12 }}>
                    {liveLocation.lat.toFixed(5)}, {liveLocation.lng.toFixed(5)}
                  </div>
                </Popup>
              </Marker>
            </>
          )}
        </MapContainer>
      </div>
    </div>
  );
}
