"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe, useSummary } from "@/lib/queries";
import { RealtimeProvider, useRealtimeState } from "@/lib/realtime";
import {
  IconBell,
  IconDevices,
  IconHome,
  IconList,
  IconLogout,
  IconMapPin,
  IconMenu,
  IconMonitor,
  IconMoon,
  IconSettings,
  IconShield,
  IconSun,
  IconX,
} from "./icons";
import { useTheme, type ThemePref } from "./theme";
import { ErrorState, IconButton, Skeleton } from "./ui";

const NAV = [
  { href: "/", label: "Prezentare generală", icon: IconHome },
  { href: "/devices", label: "Dispozitive", icon: IconDevices },
  { href: "/geofences", label: "Zone geografice", icon: IconMapPin },
  { href: "/notifications", label: "Notificări", icon: IconBell },
  { href: "/audit", label: "Jurnal de audit", icon: IconList },
  { href: "/settings", label: "Setări", icon: IconSettings },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function ThemeToggle() {
  const { pref, setPref } = useTheme();
  const opts: { v: ThemePref; label: string; Icon: typeof IconSun }[] = [
    { v: "light", label: "Temă luminoasă", Icon: IconSun },
    { v: "system", label: "Temă sistem", Icon: IconMonitor },
    { v: "dark", label: "Temă întunecată", Icon: IconMoon },
  ];
  return (
    <div role="radiogroup" aria-label="Temă" className="inline-flex rounded-lg border border-border p-0.5">
      {opts.map(({ v, label, Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={pref === v}
          aria-label={label}
          title={label}
          onClick={() => setPref(v)}
          className={clsx(
            "inline-flex size-8 items-center justify-center rounded-md",
            pref === v ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
          )}
        >
          <Icon width={16} height={16} />
        </button>
      ))}
    </div>
  );
}

function RealtimeBadge() {
  const s = useRealtimeState();
  const text = s === "connected" ? "Live" : s === "connecting" ? "Conectare…" : "Deconectat";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted" title="Canal în timp real">
      <span
        aria-hidden="true"
        className={clsx("size-2 rounded-full", s === "connected" ? "bg-success" : s === "connecting" ? "bg-warning" : "bg-border-strong")}
      />
      {text}
    </span>
  );
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { data: summary } = useSummary();
  const unread = summary?.unreadNotifications ?? 0;
  return (
    <nav aria-label="Navigare principală" className="flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={clsx(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm",
              active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            <Icon />
            <span className="flex-1">{label}</span>
            {href === "/notifications" && unread > 0 && (
              <span className="rounded-full bg-accent px-1.5 text-xs font-medium text-accent-fg" aria-label={`${unread} necitite`}>
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 px-1">
      <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-fg">
        <IconShield width={18} height={18} />
      </span>
      <span className="text-base font-semibold tracking-tight">Custos</span>
    </Link>
  );
}

function UserBlock() {
  const { data: me } = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      await api("/auth/logout", { method: "POST", noAuthRetry: true });
    } catch {
      /* cookies cleared server-side or already expired */
    }
    qc.clear();
    router.replace("/login");
  }
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{me?.displayName || "Administrator"}</p>
        <p className="truncate text-xs text-muted">{me?.email}</p>
      </div>
      <IconButton label="Deconectare" onClick={logout} disabled={busy}>
        <IconLogout />
      </IconButton>
    </div>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col gap-6 p-4">
      <Brand />
      <div className="flex-1 overflow-y-auto">
        <Nav onNavigate={onNavigate} />
      </div>
      <div className="flex items-center justify-between">
        <ThemeToggle />
        <RealtimeBadge />
      </div>
      <UserBlock />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const me = useMe();
  const [drawer, setDrawer] = useState(false);
  const pathname = usePathname();
  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  if (me.isPending) {
    return (
      <div className="flex min-h-dvh" role="status" aria-label="Se încarcă">
        <div className="hidden w-64 border-r border-border bg-surface p-4 lg:block">
          <Skeleton className="h-8 w-28" />
        </div>
        <div className="flex-1 space-y-4 p-6">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }
  if (me.isError) {
    // 401 is handled by the API client (refresh → /login). Anything else: show it.
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <ErrorState error={me.error} onRetry={() => me.refetch()} />
      </div>
    );
  }

  return (
    <RealtimeProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2"
      >
        Sari la conținut
      </a>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-border bg-surface lg:block">
          <Sidebar />
        </aside>

        {drawer && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Meniu">
            <div className="absolute inset-0 bg-black/40" onClick={() => setDrawer(false)} />
            <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-border bg-surface">
              <div className="absolute right-2 top-3">
                <IconButton label="Închide meniul" onClick={() => setDrawer(false)} autoFocus>
                  <IconX />
                </IconButton>
              </div>
              <Sidebar onNavigate={() => setDrawer(false)} />
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
            <IconButton label="Deschide meniul" onClick={() => setDrawer(true)}>
              <IconMenu />
            </IconButton>
            <Brand />
            <RealtimeBadge />
          </header>
          <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </main>
        </div>
      </div>
    </RealtimeProvider>
  );
}

