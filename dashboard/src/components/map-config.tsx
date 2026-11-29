"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_ATTRIBUTION, DEFAULT_TILE_URL } from "@/lib/map-defaults";

export interface MapConfig {
  tileUrl: string;
  attribution: string;
}


const Ctx = createContext<MapConfig>({ tileUrl: DEFAULT_TILE_URL, attribution: DEFAULT_ATTRIBUTION });

export function MapConfigProvider({ value, children }: { value: MapConfig; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useMapConfig = () => useContext(Ctx);
