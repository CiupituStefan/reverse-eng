"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { refreshSession } from "./api";
import { label, NOTIFICATION_LABEL } from "./labels";
import { qk } from "./queries";
import type { Device, Notification } from "./types";
import { useToast } from "@/components/toast";

export type RealtimeState = "connecting" | "connected" | "disconnected";
const Ctx = createContext<RealtimeState>("disconnected");
export const useRealtimeState = () => useContext(Ctx);

export interface DeviceUpdatedEvent {
  id: string;
  lastSeenAt?: string | null;
  online?: boolean;
  battery?: Device["battery"];
  status?: Device["status"];
}

/** Applies server → client events to the query cache. Exported for unit tests. */
export function applyRealtimeEvent(qc: QueryClient, event: string, payload: unknown) {
  switch (event) {
    case "device.updated": {
      const p = payload as DeviceUpdatedEvent;
      const list = qc.getQueryData<Device[]>(qk.devices);
      if (list?.some((d) => d.id === p.id)) {
        qc.setQueryData<Device[]>(qk.devices, list.map((d) => (d.id === p.id ? { ...d, ...stripUndefined(p) } : d)));
      } else if (list) {
        void qc.invalidateQueries({ queryKey: qk.devices }); // newly enrolled device
      }
      qc.setQueryData<Device>(qk.device(p.id), (d) => (d ? { ...d, ...stripUndefined(p) } : d));
      void qc.invalidateQueries({ queryKey: qk.summary });
      break;
    }
    case "notification.created": {
      const n = payload as Partial<Notification>;
      void qc.invalidateQueries({ queryKey: ["notifications"] });
      void qc.invalidateQueries({ queryKey: qk.summary });
      // device-level changes (enrolment, consent, permissions…) → refresh device data too
      void qc.invalidateQueries({ queryKey: qk.devices });
      if (n.deviceId) void qc.invalidateQueries({ queryKey: qk.device(n.deviceId) });
      break;
    }
    case "location.created": {
      const p = payload as { deviceId: string };
      void qc.invalidateQueries({ queryKey: ["device", p.deviceId, "locations"] });
      void qc.invalidateQueries({ queryKey: qk.device(p.deviceId) });
      break;
    }
    case "activity.created": {
      const p = payload as { deviceId: string };
      void qc.invalidateQueries({ queryKey: ["device", p.deviceId, "activity"] });
      void qc.invalidateQueries({ queryKey: qk.summary });
      break;
    }
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [state, setState] = useState<RealtimeState>("connecting");

  useEffect(() => {
    const origin = process.env.NEXT_PUBLIC_SOCKET_URL || undefined;
    const socket: Socket = io(origin ? `${origin.replace(/\/$/, "")}/admin` : "/admin", {
      path: "/api/socket.io",
      withCredentials: true,
      reconnectionDelayMax: 30_000,
    });
    let refreshedOnce = false;
    let stableTimer: ReturnType<typeof setTimeout> | undefined;
    socket.on("connect", () => {
      setState("connected");
      // only re-arm the refresh-once guard after the connection proved stable
      clearTimeout(stableTimer);
      stableTimer = setTimeout(() => {
        refreshedOnce = false;
      }, 10_000);
    });
    socket.on("disconnect", async (reason) => {
      setState("disconnected");
      // The backend accepts the handshake, then disconnects unauthorised sockets
      // ("io server disconnect"), which socket.io never retries on its own.
      if (reason === "io server disconnect" && !refreshedOnce) {
        refreshedOnce = true;
        if (await refreshSession()) socket.connect();
      }
    });
    socket.on("connect_error", async (err) => {
      setState("disconnected");
      // Access cookie may have expired: refresh once, then let socket.io retry.
      if (!refreshedOnce && /unauth|401|jwt|token/i.test(err.message)) {
        refreshedOnce = true;
        if (await refreshSession()) socket.connect();
      }
    });
    for (const ev of ["device.updated", "location.created", "activity.created"]) {
      socket.on(ev, (p: unknown) => applyRealtimeEvent(qc, ev, p));
    }
    socket.on("notification.created", (n: Notification) => {
      applyRealtimeEvent(qc, "notification.created", n);
      toast(n.title || label(NOTIFICATION_LABEL, n.type), n.severity === "CRITICAL" ? "error" : "info");
    });
    return () => {
      clearTimeout(stableTimer);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [qc, toast]);

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}
