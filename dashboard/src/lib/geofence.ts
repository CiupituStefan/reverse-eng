export const RADIUS_MIN = 25;
export const RADIUS_MAX = 50000;

export interface GeofenceDraft {
  id?: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  notifyOnEnter: boolean;
  notifyOnExit: boolean;
  deviceIds: string[];
}

export const EMPTY_GEOFENCE: GeofenceDraft = {
  name: "",
  latitude: null,
  longitude: null,
  radiusM: 150,
  notifyOnEnter: true,
  notifyOnExit: true,
  deviceIds: [],
};

export function validateGeofence(d: GeofenceDraft): string | null {
  if (!d.name.trim()) return "Completați numele zonei.";
  if (d.latitude === null || d.longitude === null || !Number.isFinite(d.latitude) || !Number.isFinite(d.longitude))
    return "Faceți clic pe hartă pentru a plasa centrul zonei.";
  if (d.latitude < -90 || d.latitude > 90 || d.longitude < -180 || d.longitude > 180) return "Coordonate invalide.";
  if (!Number.isFinite(d.radiusM) || d.radiusM < RADIUS_MIN || d.radiusM > RADIUS_MAX)
    return `Raza trebuie să fie între ${RADIUS_MIN} și ${RADIUS_MAX} m.`;
  return null;
}
