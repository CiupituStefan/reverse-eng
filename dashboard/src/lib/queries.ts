"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, asList } from "./api";
import type {
  Activity,
  AuditLog,
  Command,
  DashboardSummary,
  Device,
  DeviceDetail,
  DevicePolicy,
  Geofence,
  InstalledApp,
  LocationPoint,
  Notification,
  Paged,
  PolicyUpdate,
  Screenshot,
  Session,
  Settings,
  UsageReport,
  User,
} from "./types";

export const qk = {
  me: ["me"] as const,
  summary: ["summary"] as const,
  devices: ["devices"] as const,
  device: (id: string) => ["device", id] as const,
  activity: (id: string, type?: string) => ["device", id, "activity", type ?? "all"] as const,
  usage: (id: string, from: string, to: string) => ["device", id, "usage", from, to] as const,
  locations: (id: string, from: string, to: string) => ["device", id, "locations", from, to] as const,
  applications: (id: string) => ["device", id, "applications"] as const,
  screenshots: (id: string) => ["device", id, "screenshots"] as const,
  commands: (id: string) => ["device", id, "commands"] as const,
  policy: (id: string) => ["device", id, "policy"] as const,
  geofences: ["geofences"] as const,
  notifications: (unread: boolean) => ["notifications", unread ? "unread" : "all"] as const,
  audit: (action?: string) => ["audit", action ?? ""] as const,
  settings: ["settings"] as const,
  sessions: ["sessions"] as const,
};

function normalisePage<T>(data: Paged<T> | T[]): Paged<T> {
  if (Array.isArray(data)) return { items: data, nextCursor: null };
  return { items: data.items ?? [], nextCursor: data.nextCursor ?? null };
}

export const useMe = () => useQuery({ queryKey: qk.me, queryFn: () => api<User>("/auth/me"), staleTime: 60_000 });

export const useSummary = () =>
  useQuery({ queryKey: qk.summary, queryFn: () => api<DashboardSummary>("/dashboard/summary"), refetchInterval: 60_000 });

export const useDevices = () =>
  useQuery({
    queryKey: qk.devices,
    queryFn: async () => asList(await api<Device[] | Paged<Device>>("/devices")),
  });

export const useDevice = (id: string) =>
  useQuery({ queryKey: qk.device(id), queryFn: () => api<DeviceDetail>(`/devices/${id}`) });

export const useActivity = (id: string, type?: string) =>
  useInfiniteQuery({
    queryKey: qk.activity(id, type),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      normalisePage(
        await api<Paged<Activity>>(`/devices/${id}/activity`, { query: { type, limit: 50, cursor: pageParam } }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useUsage = (id: string, from: string, to: string) =>
  useQuery({
    queryKey: qk.usage(id, from, to),
    queryFn: () => api<UsageReport>(`/devices/${id}/usage`, { query: { from, to } }),
  });

export const useLocations = (id: string, from: string, to: string) =>
  useQuery({
    queryKey: qk.locations(id, from, to),
    queryFn: async () =>
      asList(await api<LocationPoint[]>(`/devices/${id}/locations`, { query: { from, to, limit: 1000 } })),
  });

export const useApplications = (id: string) =>
  useQuery({
    queryKey: qk.applications(id),
    queryFn: async () => asList(await api<InstalledApp[]>(`/devices/${id}/applications`)),
  });

export const useScreenshots = (id: string, enabled = true) =>
  useQuery({
    queryKey: qk.screenshots(id),
    enabled,
    queryFn: async () => asList(await api<Screenshot[]>(`/devices/${id}/screenshots`)),
  });

export const useCommands = (id: string) =>
  useQuery({
    queryKey: qk.commands(id),
    queryFn: async () => asList(await api<Command[]>(`/devices/${id}/commands`)),
    refetchInterval: 15_000,
  });

export const usePolicy = (id: string) =>
  useQuery({ queryKey: qk.policy(id), queryFn: () => api<DevicePolicy>(`/devices/${id}/policy`) });

export const useGeofences = () =>
  useQuery({ queryKey: qk.geofences, queryFn: async () => asList(await api<Geofence[]>("/geofences")) });

export const useNotifications = (unread: boolean) =>
  useInfiniteQuery({
    queryKey: qk.notifications(unread),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      normalisePage(
        await api<Paged<Notification>>("/notifications", {
          query: { unread: unread ? "true" : undefined, limit: 50, cursor: pageParam },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useAudit = (action?: string) =>
  useInfiniteQuery({
    queryKey: qk.audit(action),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      normalisePage(await api<Paged<AuditLog>>("/audit-logs", { query: { action, limit: 50, cursor: pageParam } })),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: () => api<Settings>("/settings") });

export const useSessions = () =>
  useQuery({ queryKey: qk.sessions, queryFn: async () => asList(await api<Session[]>("/auth/sessions")) });

export function useSavePolicy(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PolicyUpdate) => api<DevicePolicy>(`/devices/${id}/policy`, { method: "PUT", body }),
    onSuccess: (data) => {
      if (data) qc.setQueryData(qk.policy(id), data);
      void qc.invalidateQueries({ queryKey: qk.policy(id) });
      void qc.invalidateQueries({ queryKey: qk.commands(id) });
      void qc.invalidateQueries({ queryKey: qk.geofences });
    },
  });
}
