"use client";

import "leaflet/dist/leaflet.css";
import type { LatLngBoundsExpression, LatLngExpression, LeafletMouseEvent } from "leaflet";
import { useEffect, useMemo } from "react";
import { Circle, CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import { formatDateTime } from "@/lib/format";

export const TILE_URL = process.env.NEXT_PUBLIC_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION =
  process.env.NEXT_PUBLIC_TILE_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

/** Default centre: Bucharest. */
const DEFAULT_CENTER: [number, number] = [44.4268, 26.1025];

export interface MapPoint {
  latitude: number;
  longitude: number;
  recordedAt?: string;
  accuracyM?: number | null;
}
export interface MapCircle {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  highlighted?: boolean;
}

function FitBounds({ bounds }: { bounds: LatLngBoundsExpression | null }) {
  const map = useMap();
  useEffect(() => {
    if (bounds) map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
  }, [map, bounds]);
  return null;
}

function ClickHandler({ onClick }: { onClick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e: LeafletMouseEvent) => onClick(e.latlng.lat, e.latlng.lng) });
  return null;
}

export default function MapView({
  points = [],
  circles = [],
  draft,
  onMapClick,
  className = "h-[420px]",
  ariaLabel,
}: {
  points?: MapPoint[];
  circles?: MapCircle[];
  draft?: { latitude: number; longitude: number; radiusM: number } | null;
  onMapClick?: (lat: number, lng: number) => void;
  className?: string;
  ariaLabel: string;
}) {
  const line: LatLngExpression[] = useMemo(() => points.map((p) => [p.latitude, p.longitude]), [points]);
  const bounds = useMemo<LatLngBoundsExpression | null>(() => {
    const all: [number, number][] = [
      ...points.map((p) => [p.latitude, p.longitude] as [number, number]),
      ...circles.map((c) => [c.latitude, c.longitude] as [number, number]),
    ];
    if (draft) all.push([draft.latitude, draft.longitude]);
    if (all.length === 0) return null;
    if (all.length === 1) {
      const [lat, lng] = all[0]!;
      return [
        [lat - 0.005, lng - 0.005],
        [lat + 0.005, lng + 0.005],
      ];
    }
    return all;
    // draft intentionally excluded so the map does not jump while dragging the radius slider
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, circles]);
  const last = points[points.length - 1];

  return (
    <div className={`overflow-hidden rounded-lg border border-border ${className}`} role="region" aria-label={ariaLabel}>
      <MapContainer center={DEFAULT_CENTER} zoom={12} className="h-full w-full" scrollWheelZoom>
        <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} maxZoom={19} />
        <FitBounds bounds={bounds} />
        {onMapClick && <ClickHandler onClick={onMapClick} />}
        {circles.map((c) => (
          <Circle
            key={c.id}
            center={[c.latitude, c.longitude]}
            radius={c.radiusM}
            pathOptions={{
              color: "var(--accent)",
              weight: c.highlighted ? 3 : 1.5,
              fillOpacity: c.highlighted ? 0.2 : 0.1,
            }}
          >
            <Tooltip>{c.name}</Tooltip>
          </Circle>
        ))}
        {draft && (
          <Circle
            center={[draft.latitude, draft.longitude]}
            radius={draft.radiusM}
            pathOptions={{ color: "var(--accent)", weight: 2, dashArray: "6 4", fillOpacity: 0.15 }}
          />
        )}
        {line.length > 1 && <Polyline positions={line} pathOptions={{ color: "var(--accent)", weight: 3, opacity: 0.8 }} />}
        {points.map((p, i) =>
          i === points.length - 1 ? null : (
            <CircleMarker
              key={i}
              center={[p.latitude, p.longitude]}
              radius={3}
              pathOptions={{ color: "var(--accent)", fillOpacity: 0.8, weight: 1 }}
            >
              {p.recordedAt && <Tooltip>{formatDateTime(p.recordedAt)}</Tooltip>}
            </CircleMarker>
          ),
        )}
        {last && (
          <CircleMarker
            center={[last.latitude, last.longitude]}
            radius={8}
            pathOptions={{ color: "#ffffff", weight: 2, fillColor: "var(--accent)", fillOpacity: 1 }}
          >
            <Tooltip permanent={false}>
              Ultima poziție{last.recordedAt ? ` · ${formatDateTime(last.recordedAt)}` : ""}
              {last.accuracyM ? ` · ±${Math.round(last.accuracyM)} m` : ""}
            </Tooltip>
          </CircleMarker>
        )}
      </MapContainer>
    </div>
  );
}
