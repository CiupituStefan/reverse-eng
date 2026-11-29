/**
 * Server-side runtime configuration. `TILE_URL` / `TILE_ATTRIBUTION` are read when
 * the server handles a request, so a Docker image can be re-pointed at another tile
 * server without rebuilding. `NEXT_PUBLIC_*` variants are build-time fallbacks.
 */
import { DEFAULT_ATTRIBUTION, DEFAULT_TILE_URL } from "@/lib/map-defaults";

export function tileConfig() {
  const env = process.env;
  return {
    tileUrl: env["TILE_URL"] || env.NEXT_PUBLIC_TILE_URL || DEFAULT_TILE_URL,
    attribution: env["TILE_ATTRIBUTION"] || env.NEXT_PUBLIC_TILE_ATTRIBUTION || DEFAULT_ATTRIBUTION,
  };
}
