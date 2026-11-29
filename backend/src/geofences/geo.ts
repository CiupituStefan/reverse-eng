/** Pure geometry helpers for server-side geofence evaluation. */

const EARTH_RADIUS_M = 6_371_008.8;

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface Fence {
  id: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface Point {
  latitude: number;
  longitude: number;
  accuracyM?: number | null;
  recordedAt: Date;
}

export interface Transition {
  geofenceId: string;
  transition: 'ENTER' | 'EXIT';
  at: Date;
}

/**
 * Walks points in time order and emits ENTER/EXIT transitions against the
 * previous state. Points whose accuracy circle straddles the boundary are
 * ignored (hysteresis) so a jittery fix does not flap in and out.
 */
export function evaluateGeofences(
  fences: Fence[],
  points: Point[],
  previous: Map<string, boolean>,
): { transitions: Transition[]; state: Map<string, boolean> } {
  const state = new Map(previous);
  const transitions: Transition[] = [];
  const ordered = [...points].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  for (const p of ordered) {
    const acc = Math.max(0, p.accuracyM ?? 0);
    for (const f of fences) {
      const d = haversineMeters(p.latitude, p.longitude, f.latitude, f.longitude);
      let inside: boolean | null;
      if (d + acc <= f.radiusM) inside = true;
      else if (d - acc > f.radiusM) inside = false;
      else inside = null; // ambiguous
      if (inside === null) continue;
      const prev = state.get(f.id);
      if (prev === undefined) {
        state.set(f.id, inside);
        // First fix inside a zone counts as ENTER; first fix outside is just the baseline.
        if (inside) transitions.push({ geofenceId: f.id, transition: 'ENTER', at: p.recordedAt });
      } else if (prev !== inside) {
        state.set(f.id, inside);
        transitions.push({ geofenceId: f.id, transition: inside ? 'ENTER' : 'EXIT', at: p.recordedAt });
      }
    }
  }
  return { transitions, state };
}
