"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "./ui";

const loading = () => <Skeleton className="h-56 w-full" />;

export const EventsByDayChart = dynamic(() => import("./charts").then((m) => m.EventsByDayChart), { ssr: false, loading });
export const UsageByDayChart = dynamic(() => import("./charts").then((m) => m.UsageByDayChart), { ssr: false, loading });
export const UsageByAppChart = dynamic(() => import("./charts").then((m) => m.UsageByAppChart), { ssr: false, loading });
