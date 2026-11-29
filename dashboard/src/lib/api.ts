/**
 * Small typed fetch wrapper for the Custos admin API.
 *
 * - Same-origin requests to /api/v1 (Next rewrites /api/* to the backend), so the
 *   httpOnly auth cookies are first-party. Tokens are never read or stored by JS.
 * - Non-GET requests echo the readable `custos_csrf` cookie in `X-CSRF-Token`
 *   (double-submit, API doc §1.1).
 * - On 401 it calls POST /auth/refresh once (shared between concurrent callers)
 *   and retries; if that fails the session is over and we go to /login.
 */

export const API_BASE = "/api/v1";
export const CSRF_COOKIE = "custos_csrf";
export const CSRF_HEADER = "X-CSRF-Token";

export interface ApiErrorBody {
  statusCode?: number;
  error?: string;
  message?: string | string[];
  details?: unknown[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown[];
  readonly retryAfter?: number;

  constructor(status: number, body: ApiErrorBody | null, retryAfter?: number) {
    const msg = Array.isArray(body?.message) ? body?.message.join("; ") : body?.message;
    super(msg || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.code = body?.error;
    this.details = body?.details;
    this.retryAfter = retryAfter;
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Query;
  /** Do not attempt refresh/redirect on 401 (used by auth endpoints). */
  noAuthRetry?: boolean;
  signal?: AbortSignal;
}

/** Paths for which a 401 means "bad credentials", not "expired session". */
const NO_REFRESH_PATHS = ["/auth/login", "/auth/mfa/verify", "/auth/refresh", "/auth/logout"];

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function buildUrl(path: string, query?: Query): string {
  const qs = new URLSearchParams();
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === "") continue;
      qs.set(k, String(v));
    }
  }
  const s = qs.toString();
  return `${API_BASE}${path}${s ? `?${s}` : ""}`;
}

// --- unauthorised handling (injectable for tests) ---------------------------
let onUnauthorized: () => void = () => {
  if (typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/login")) return;
  const next = window.location.pathname + window.location.search;
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

let refreshing: Promise<boolean> | null = null;

/** POST /auth/refresh, deduplicated across concurrent 401s. */
export function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(buildUrl("/auth/refresh"), {
          method: "POST",
          credentials: "include",
          headers: csrfHeaders(),
        });
        return res.ok;
      } catch {
        return false;
      }
    })().finally(() => {
      // callers already holding the promise share its result; later 401s start a new refresh
      refreshing = null;
    });
  }
  return refreshing;
}

function csrfHeaders(): Record<string, string> {
  const token = readCookie(CSRF_COOKIE);
  return token ? { [CSRF_HEADER]: token } : {};
}

async function parseError(res: Response): Promise<ApiError> {
  let body: ApiErrorBody | null = null;
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    body = null;
  }
  const ra = res.headers.get("Retry-After");
  return new ApiError(res.status, body, ra ? Number(ra) : undefined);
}

async function rawRequest(path: string, opts: RequestOptions, accept?: string): Promise<Response> {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = { Accept: accept ?? "application/json" };
  if (method !== "GET") Object.assign(headers, csrfHeaders());
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  return fetch(buildUrl(path, opts.query), {
    method,
    headers,
    body,
    credentials: "include",
    cache: "no-store",
    signal: opts.signal,
  });
}

async function requestWithRetry(path: string, opts: RequestOptions, accept?: string): Promise<Response> {
  let res = await rawRequest(path, opts, accept);
  if (res.status === 401 && !opts.noAuthRetry && !NO_REFRESH_PATHS.includes(path)) {
    const ok = await refreshSession();
    if (!ok) {
      // the session is gone → login page
      onUnauthorized();
      return res;
    }
    // A 401 after a successful refresh is a credential error from the endpoint itself
    // (e.g. wrong current password on /auth/password); surface it, do not log out.
    res = await rawRequest(path, opts, accept);
  }
  return res;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await requestWithRetry(path, opts);
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Fetches a binary/text resource (CSV, JSON export, screenshot) with the same auth handling. */
export async function apiBlob(path: string, opts: RequestOptions = {}, accept = "*/*"): Promise<Blob> {
  const res = await requestWithRetry(path, opts, accept);
  if (!res.ok) throw await parseError(res);
  return res.blob();
}

/** Triggers a browser download of a Blob. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Accepts either a bare array or `{ items }` (the contract is loose for some lists). */
export function asList<T>(data: T[] | { items: T[] } | null | undefined): T[] {
  if (!data) return [];
  return Array.isArray(data) ? data : (data.items ?? []);
}

/** Romanian wording for messages the backend sends in English. */
const MESSAGE_RO: [RegExp, string][] = [
  [/^invalid email or password/i, "E-mail sau parolă incorecte."],
  [/temporarily locked/i, "Cont blocat temporar după încercări repetate. Reîncercați mai târziu."],
  [/mfa challenge expired|invalid mfa token/i, "Sesiunea de verificare a expirat. Autentificați-vă din nou."],
  [/^invalid verification code/i, "Cod de verificare invalid."],
  [/^invalid password or code/i, "Parolă sau cod invalid."],
  [/^current password is incorrect/i, "Parola curentă este greșită."],
  [/must differ from the current/i, "Parola nouă trebuie să difere de cea curentă."],
  [/^mfa is already enabled/i, "Autentificarea în doi pași este deja activă."],
  [/^session expired/i, "Sesiunea a expirat. Autentificați-vă din nou."],
  [/csrf/i, "Token CSRF invalid. Reîncărcați pagina."],
  [/^device is revoked/i, "Dispozitivul este revocat."],
  [/screenshotOnDemand/i, "Activați „Permite capturi de ecran la cerere” în fila Reguli."],
  [/not consented to screenshots/i, "Utilizatorul nu a consimțit la capturi de ecran."],
  [/not consented to location/i, "Utilizatorul nu a consimțit la localizare."],
  [/only available on windows/i, "Capturile de ecran sunt disponibile doar pe Windows."],
  [/^unknown timezone/i, "Fus orar necunoscut."],
  [/^validation failed/i, "Date invalide."],
  [/not found$/i, "Elementul nu a fost găsit."],
];

export function translateMessage(msg: string): string {
  for (const [re, ro] of MESSAGE_RO) if (re.test(msg)) return ro;
  return msg;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return err.retryAfter
        ? `Prea multe încercări. Reîncercați peste ${err.retryAfter} s.`
        : "Prea multe încercări. Reîncercați mai târziu.";
    }
    if (err.status === 403 && err.code === "ConsentRequired") return "Dispozitivul nu are consimțământ pentru această acțiune.";
    if (err.status >= 500) return "Eroare de server. Reîncercați.";
    return translateMessage(err.message);
  }
  if (err instanceof TypeError) return "Serverul nu poate fi contactat.";
  return err instanceof Error ? err.message : "Eroare necunoscută.";
}
