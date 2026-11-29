import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, apiBlob, ApiError, asList, buildUrl, errorMessage, readCookie, setUnauthorizedHandler } from "@/lib/api";

type Call = { url: string; init: RequestInit };
const json = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

let calls: Call[];
let responder: (c: Call, i: number) => Response | Promise<Response>;
let onUnauth: ReturnType<typeof vi.fn>;

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const c = { url, init };
      calls.push(c);
      return responder(c, calls.length - 1);
    }),
  );
  onUnauth = vi.fn();
  setUnauthorizedHandler(onUnauth);
});
afterEach(() => vi.unstubAllGlobals());

const header = (c: Call, name: string) => new Headers(c.init.headers).get(name);

describe("api client", () => {
  it("builds same-origin /api/v1 URLs and drops empty query params", () => {
    expect(buildUrl("/devices", { status: "ACTIVE", platform: "", x: undefined, n: 0 })).toBe("/api/v1/devices?status=ACTIVE&n=0");
  });

  it("GET sends credentials and no CSRF header", async () => {
    document.cookie = "custos_csrf=tok123; path=/";
    responder = () => json(200, [{ id: "1" }]);
    const res = await api("/devices");
    expect(res).toEqual([{ id: "1" }]);
    expect(calls[0]!.init.credentials).toBe("include");
    expect(header(calls[0]!, "X-CSRF-Token")).toBeNull();
  });

  it("non-GET echoes the custos_csrf cookie in X-CSRF-Token and sends JSON", async () => {
    document.cookie = "custos_csrf=abc%2Fdef; path=/";
    responder = () => json(201, { id: "c1" });
    await api("/devices/1/commands", { method: "POST", body: { type: "SYNC_NOW" } });
    expect(header(calls[0]!, "X-CSRF-Token")).toBe("abc/def");
    expect(header(calls[0]!, "Content-Type")).toBe("application/json");
    expect(calls[0]!.init.body).toBe(JSON.stringify({ type: "SYNC_NOW" }));
  });

  it("returns undefined for 204", async () => {
    responder = () => new Response(null, { status: 204 });
    await expect(api("/notifications/read-all", { method: "POST" })).resolves.toBeUndefined();
  });

  it("on 401 refreshes once and retries the original request", async () => {
    document.cookie = "custos_csrf=c1; path=/";
    responder = (c, i) => {
      if (i === 0) return json(401, { statusCode: 401, message: "expired" });
      if (c.url === "/api/v1/auth/refresh") return json(200, { user: {} });
      return json(200, { ok: true });
    };
    await expect(api("/auth/me")).resolves.toEqual({ ok: true });
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/auth/me", "/api/v1/auth/refresh", "/api/v1/auth/me"]);
    expect(calls[1]!.init.method).toBe("POST");
    expect(header(calls[1]!, "X-CSRF-Token")).toBe("c1");
    expect(onUnauth).not.toHaveBeenCalled();
  });

  it("when refresh fails it calls the unauthorized handler (→ /login) and throws 401", async () => {
    responder = () => json(401, { statusCode: 401, message: "nope" });
    const err = (await api("/devices").catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(401);
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/devices", "/api/v1/auth/refresh"]);
    expect(onUnauth).toHaveBeenCalledTimes(1);
  });

  it("a 401 after a successful refresh is an endpoint error: thrown, no logout", async () => {
    responder = (c) =>
      c.url.endsWith("/auth/refresh")
        ? json(200, {})
        : json(401, { statusCode: 401, error: "Unauthorized", message: "Current password is incorrect" });
    const err = (await api("/auth/password", { method: "POST", body: {} }).catch((e) => e)) as ApiError;
    expect(err.status).toBe(401);
    expect(errorMessage(err)).toBe("Parola curentă este greșită.");
    expect(onUnauth).not.toHaveBeenCalled();
  });

  it("concurrent 401s share a single refresh call", async () => {
    let refreshed = false;
    responder = (c) => {
      if (c.url === "/api/v1/auth/refresh") {
        refreshed = true;
        return json(200, {});
      }
      return refreshed ? json(200, { url: c.url }) : json(401, {});
    };
    const [a, b] = await Promise.all([api("/a"), api("/b")]);
    expect(a).toEqual({ url: "/api/v1/a" });
    expect(b).toEqual({ url: "/api/v1/b" });
    expect(calls.filter((c) => c.url === "/api/v1/auth/refresh")).toHaveLength(1);
  });

  it("does not refresh on 401 from the login endpoint (bad credentials)", async () => {
    responder = () => json(401, { statusCode: 401, error: "Unauthorized", message: "Invalid email or password" });
    const err = (await api("/auth/login", { method: "POST", body: {} }).catch((e) => e)) as ApiError;
    expect(err.message).toBe("Invalid email or password");
    expect(calls).toHaveLength(1);
    expect(onUnauth).not.toHaveBeenCalled();
  });

  it("parses error body, joins array messages and reads Retry-After", async () => {
    responder = () => json(429, { statusCode: 429, error: "Too Many Requests", message: ["a", "b"] }, { "Retry-After": "30" });
    const err = (await api("/x").catch((e) => e)) as ApiError;
    expect(err.status).toBe(429);
    expect(err.message).toBe("a; b");
    expect(err.retryAfter).toBe(30);
    expect(errorMessage(err)).toBe("Prea multe încercări. Reîncercați peste 30 s.");
  });

  it("apiBlob returns a blob and also refreshes on 401", async () => {
    responder = (c, i) => (i === 0 ? json(401, {}) : c.url.endsWith("/refresh") ? json(200, {}) : new Response("a,b\n1,2", { status: 200 }));
    const blob = await apiBlob("/reports/usage", { query: { format: "csv" } }, "text/csv");
    expect(await blob.text()).toBe("a,b\n1,2");
    expect(calls[2]!.url).toBe("/api/v1/reports/usage?format=csv");
  });

  it("errorMessage maps network and consent errors", () => {
    expect(errorMessage(new TypeError("fetch failed"))).toBe("Serverul nu poate fi contactat.");
    expect(errorMessage(new ApiError(403, { error: "ConsentRequired", message: "x" }))).toMatch(/consimțământ/);
    expect(errorMessage(new ApiError(500, { message: "boom" }))).toBe("Eroare de server. Reîncercați.");
  });

  it("readCookie and asList helpers", () => {
    document.cookie = "a=1; path=/";
    document.cookie = "custos_csrf=x%3Dy; path=/";
    expect(readCookie("custos_csrf")).toBe("x=y");
    expect(readCookie("missing")).toBeNull();
    expect(asList([1, 2])).toEqual([1, 2]);
    expect(asList({ items: [3] })).toEqual([3]);
    expect(asList(undefined)).toEqual([]);
  });
});
