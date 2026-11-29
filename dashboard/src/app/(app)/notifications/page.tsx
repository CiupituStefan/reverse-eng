"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { NotificationItem } from "@/components/domain";
import { useToast } from "@/components/toast";
import { Button, Card, cx, EmptyState, ErrorState, PageHeader, SkeletonRows } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { qk, useNotifications, useSummary } from "@/lib/queries";

export default function NotificationsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <Notifications />
    </Suspense>
  );
}

function Notifications() {
  const params = useSearchParams();
  const router = useRouter();
  const unreadOnly = params.get("unread") === "1";
  const q = useNotifications(unreadOnly);
  const summary = useSummary();
  const qc = useQueryClient();
  const toast = useToast();
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["notifications"] });
    void qc.invalidateQueries({ queryKey: qk.summary });
  };
  const markOne = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: "POST" }),
    onSuccess: refresh,
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const markAll = useMutation({
    mutationFn: () => api("/notifications/read-all", { method: "POST" }),
    onSuccess: () => {
      refresh();
      toast("Toate notificările au fost marcate ca citite.", "success");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const unreadCount = summary.data?.unreadNotifications ?? 0;

  return (
    <>
      <PageHeader
        title="Notificări"
        description={summary.data ? `${unreadCount} necitite` : undefined}
        actions={
          <Button onClick={() => markAll.mutate()} loading={markAll.isPending} disabled={unreadCount === 0}>
            Marchează toate ca citite
          </Button>
        }
      />
      <div role="tablist" aria-label="Filtru" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-0.5">
        {[
          { v: false, label: "Toate" },
          { v: true, label: "Necitite" },
        ].map((o) => (
          <button
            key={o.label}
            role="tab"
            type="button"
            aria-selected={unreadOnly === o.v}
            onClick={() => router.replace(o.v ? "/notifications?unread=1" : "/notifications")}
            className={cx(
              "rounded-md px-3 py-1.5 text-sm",
              unreadOnly === o.v ? "bg-surface-2 font-medium text-fg" : "text-muted hover:text-fg",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <Card>
        {q.isPending ? (
          <SkeletonRows rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title={unreadOnly ? "Nicio notificare necitită" : "Nicio notificare"} />
        ) : (
          <>
            <ul className="divide-y divide-border">
              {items.map((n) => (
                <NotificationItem key={n.id} n={n} onMarkRead={(id) => markOne.mutate(id)} />
              ))}
            </ul>
            {q.hasNextPage && (
              <div className="flex justify-center border-t border-border p-4">
                <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
                  Încarcă mai multe
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}
