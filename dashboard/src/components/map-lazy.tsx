"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "./ui";

/** Leaflet touches `window`, so the map is client-only. */
export const MapView = dynamic(() => import("./map"), {
  ssr: false,
  loading: () => <Skeleton className="h-[420px] w-full" />,
});
