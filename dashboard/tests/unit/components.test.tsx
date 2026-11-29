import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { renderWithClient } from "./utils";

const replace = vi.fn();
let search = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
  usePathname: () => "/",
  useParams: () => ({}),
}));
// recharts needs layout APIs jsdom does not have; charts are covered by e2e
vi.mock("@/components/charts-lazy", () => ({
  EventsByDayChart: () => <div data-testid="events-chart" />,
  UsageByDayChart: () => <div />,
  UsageByAppChart: () => <div />,
}));

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  replace.mockReset();
  search = new URLSearchParams();
});
afterAll(() => server.close());

// MSW in node needs absolute URLs; the client uses relative ones → resolve against jsdom origin.
const u = (p: string) => new URL(`/api/v1${p}`, window.location.origin).toString();

describe("LoginForm", () => {
  it("logs in directly when MFA is not required and honours ?next=", async () => {
    search = new URLSearchParams("next=/devices");
    let body: unknown;
    server.use(
      http.post(u("/auth/login"), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ mfaRequired: false, user: { id: "1", email: "a@b.c", mfaEnabled: false } });
      }),
    );
    const { LoginForm } = await import("@/app/login/login-form");
    renderWithClient(<LoginForm />);
    await userEvent.type(screen.getByLabelText("E-mail"), " a@b.c ");
    await userEvent.type(screen.getByLabelText("Parolă"), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: "Autentificare" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/devices"));
    expect(body).toEqual({ email: "a@b.c", password: "secret-password" });
  });

  it("shows the TOTP step, supports recovery codes and verifies", async () => {
    let verifyBody: { mfaToken?: string; code?: string } = {};
    server.use(
      http.post(u("/auth/login"), () => HttpResponse.json({ mfaRequired: true, mfaToken: "mfa-tok" })),
      http.post(u("/auth/mfa/verify"), async ({ request }) => {
        verifyBody = (await request.json()) as typeof verifyBody;
        return verifyBody.code === "ABCD-1234"
          ? HttpResponse.json({ user: { id: "1", email: "a@b.c", mfaEnabled: true } })
          : HttpResponse.json({ statusCode: 401, message: "Invalid verification code" }, { status: 401 });
      }),
    );
    const { LoginForm } = await import("@/app/login/login-form");
    renderWithClient(<LoginForm />);
    await userEvent.type(screen.getByLabelText("E-mail"), "a@b.c");
    await userEvent.type(screen.getByLabelText("Parolă"), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Autentificare" }));
    expect(await screen.findByRole("heading", { name: "Verificare în doi pași" })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Cod de verificare"), "111 111");
    await userEvent.click(screen.getByRole("button", { name: "Verifică" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cod de verificare invalid.");
    expect(verifyBody).toEqual({ mfaToken: "mfa-tok", code: "111111" });

    await userEvent.click(screen.getByRole("button", { name: "Folosește un cod de recuperare" }));
    await userEvent.type(screen.getByLabelText("Cod de recuperare"), "ABCD-1234");
    await userEvent.click(screen.getByRole("button", { name: "Verifică" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("maps 401 to a Romanian credentials error", async () => {
    server.use(http.post(u("/auth/login"), () => HttpResponse.json({ statusCode: 401, error: "Unauthorized", message: "Invalid email or password" }, { status: 401 })));
    const { LoginForm } = await import("@/app/login/login-form");
    renderWithClient(<LoginForm />);
    await userEvent.type(screen.getByLabelText("E-mail"), "a@b.c");
    await userEvent.type(screen.getByLabelText("Parolă"), "bad");
    await userEvent.click(screen.getByRole("button", { name: "Autentificare" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("E-mail sau parolă incorecte.");
  });
});

describe("PairingDialog", () => {
  it("creates a code and shows code, QR and countdown", async () => {
    let sent: unknown;
    server.use(
      http.post(u("/pairing-codes"), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({
          code: "K7Q2-9MZX",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          enrollUrl: "custos://enroll?server=https%3A%2F%2Fx&code=K7Q2-9MZX",
        });
      }),
    );
    const { PairingDialog } = await import("@/components/pairing-dialog");
    renderWithClient(<PairingDialog open onClose={() => {}} />);
    await userEvent.selectOptions(screen.getByLabelText("Platformă (opțional)"), "WINDOWS");
    await userEvent.click(screen.getByRole("button", { name: "Generează cod" }));
    expect(await screen.findByTestId("pairing-code")).toHaveTextContent("K7Q2-9MZX");
    expect(sent).toEqual({ platform: "WINDOWS" });
    expect(screen.getByText(/Expiră în/)).toHaveTextContent(/1[45]:\d\d/);
    expect(await screen.findByRole("img", { name: /Cod QR pentru înrolare/ })).toHaveAttribute("src", expect.stringMatching(/^data:image\/png/));
  });
});

describe("Overview page", () => {
  it("renders counts and honest empty states", async () => {
    server.use(
      http.get(u("/dashboard/summary"), () =>
        HttpResponse.json({
          devices: { total: 0, active: 0, online: 0, revoked: 0 },
          lastSyncAt: null,
          unreadNotifications: 0,
          recentNotifications: [],
          recentActivity: [],
          eventsByDay: [{ date: "2026-11-29", count: 0 }],
          byPlatform: { ANDROID: 0, IOS: 0, WINDOWS: 0 },
          system: { database: "ok", redis: "unavailable", uptimeSec: 120, version: "1.0.0" },
        }),
      ),
    );
    const { default: OverviewPage } = await import("@/app/(app)/page");
    renderWithClient(<OverviewPage />);
    expect(await screen.findByText("Niciun eveniment în ultimele 14 zile")).toBeInTheDocument();
    expect(screen.getByText("Nicio notificare")).toBeInTheDocument();
    expect(screen.getByText("Niciun dispozitiv înrolat.")).toBeInTheDocument();
    expect(screen.getByText("Funcțional")).toBeInTheDocument();
    expect(screen.getByText("Indisponibil")).toBeInTheDocument();
    expect(screen.getByText(/niciuna încă/)).toBeInTheDocument();
    expect(screen.queryByTestId("events-chart")).toBeNull();
  });
});

describe("NotificationItem", () => {
  it("renders user-controlled text as text (no HTML injection) and marks read", async () => {
    const { NotificationItem } = await import("@/components/domain");
    const onMarkRead = vi.fn();
    const { container } = renderWithClient(
      <ul>
        <NotificationItem
          n={{
            id: "n1",
            type: "SECURITY",
            severity: "CRITICAL",
            title: '<img src=x onerror="alert(1)">',
            body: "<script>bad()</script>",
            device: { id: "d1", name: "<b>Dev</b>" },
            readAt: null,
            createdAt: new Date().toISOString(),
          }}
          onMarkRead={onMarkRead}
        />
      </ul>,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "<b>Dev</b>" })).toHaveAttribute("href", "/devices/d1");
    expect(screen.getByText("Critic")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Marchează citită" }));
    expect(onMarkRead).toHaveBeenCalledWith("n1");
  });
});

describe("Delete confirmation", () => {
  it("enables the delete button only after typing the exact device name", async () => {
    const { OverviewTab } = await import("@/app/(app)/devices/[id]/tabs/overview");
    renderWithClient(
      <OverviewTab
        device={{
          id: "d1",
          name: "Pixel Ana",
          platform: "ANDROID",
          status: "ACTIVE",
          online: true,
          consentedScopes: ["DEVICE_INFO"],
          createdAt: new Date().toISOString(),
          permissions: [],
          activeConsent: null,
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Șterge dispozitivul și datele" }));
    const dialog = screen.getByRole("dialog", { name: "Ștergere definitivă" });
    const btn = within(dialog).getByRole("button", { name: "Șterge definitiv" });
    expect(btn).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "Pixel An");
    expect(btn).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "a");
    expect(btn).toBeEnabled();
  });
});

describe("realtime cache updates", () => {
  it("device.updated patches the devices list in place", async () => {
    const { applyRealtimeEvent } = await import("@/lib/realtime");
    const { qk } = await import("@/lib/queries");
    const qc = new QueryClient();
    qc.setQueryData(qk.devices, [
      { id: "a", name: "A", online: false, battery: null },
      { id: "b", name: "B", online: false },
    ]);
    applyRealtimeEvent(qc, "device.updated", { id: "a", online: true, battery: { level: 0.5, charging: true }, lastSeenAt: undefined });
    const list = qc.getQueryData<{ id: string; online: boolean; name: string }[]>(qk.devices)!;
    expect(list[0]).toMatchObject({ id: "a", name: "A", online: true, battery: { level: 0.5, charging: true } });
    expect(list[1]).toMatchObject({ id: "b", online: false });
  });
});

describe("realtime: unknown device / notifications", () => {
  it("invalidates the device list for a device not yet in cache and on notifications", async () => {
    const { applyRealtimeEvent } = await import("@/lib/realtime");
    const { qk } = await import("@/lib/queries");
    const qc = new QueryClient();
    qc.setQueryData(qk.devices, [{ id: "a", name: "A", online: false }]);
    applyRealtimeEvent(qc, "device.updated", { id: "zzz", online: true });
    expect(qc.getQueryState(qk.devices)?.isInvalidated).toBe(true);
    qc.setQueryData(qk.devices, [{ id: "a", name: "A", online: false }]);
    qc.setQueryData(qk.device("d1"), { id: "d1" });
    applyRealtimeEvent(qc, "notification.created", { id: "n", type: "DEVICE_ENROLLED", deviceId: "d1" });
    expect(qc.getQueryState(qk.devices)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(qk.device("d1"))?.isInvalidated).toBe(true);
  });
});
