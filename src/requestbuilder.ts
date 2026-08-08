// src/requestbuilder.ts
//
// Small typed HTTP client for the Zotero local API. Handles query-string building, the
// request timeout from config, the `Zotero-API-Version` header, the `Zotero-Server-ID`
// handshake (Zotero 10+), write authentication via the local API key, JSON-vs-text response
// detection, and rich error messages.

import { API_CONFIG } from "./config.js";

export type QueryValue = string | number | boolean;
export type QueryParams = Record<string, QueryValue | QueryValue[] | undefined>;

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

// none     – never attach the API key (used for the authorize handshake and plain reads)
// optional – attach the key if one is configured
// required – attach the key, or fail loudly if none is configured (writes)
type AuthMode = "none" | "optional" | "required";

export interface RequestOptions {
  method?: HttpMethod;
  query?: QueryParams;
  body?: unknown; // objects are JSON-encoded; strings are sent verbatim
  headers?: Record<string, string>;
  auth?: AuthMode;
  // Internal: skip the server-ID header even on writes (used by the bootstrap GET that
  // discovers the server ID itself).
  noServerId?: boolean;
  // Internal: mark a request as already retried after a 412 so we don't loop forever.
  _retried412?: boolean;
}

export interface ZoteroResponse<T = unknown> {
  data: T;
  status: number;
  headers: Headers;
  totalResults: number | undefined; // from the `Total-Results` header, when present
  lastModifiedVersion: number | undefined; // from the `Last-Modified-Version` header
}

const WRITE_METHODS = new Set<HttpMethod>(["POST", "PUT", "PATCH", "DELETE"]);

// ---------------------------------------------------------------------------
// Zotero-Server-ID handling (Zotero 10+).
//
// Every local API response includes a `Zotero-Server-ID` header identifying the running
// Zotero instance. Write requests (including POST /api/local/authorize) MUST send it back
// in a `Zotero-Server-ID` request header, or the server returns `428 Precondition Required`.
// A `412 Precondition Failed` means our cached ID belongs to a different Zotero instance, so
// we discard it, refetch, and retry. We attach the header on reads too (optional but safe),
// which lets us detect a switched instance early.
// ---------------------------------------------------------------------------
let cachedServerId: string | undefined;

/** Return the cached server ID, fetching it from `GET /api/` on first use. */
export async function getServerId(): Promise<string> {
  if (cachedServerId) return cachedServerId;
  const res = await request<unknown>("/", { method: "GET", auth: "none", noServerId: true });
  const id = res.headers.get("Zotero-Server-ID");
  if (!id) {
    throw new Error(
      "The running Zotero did not return a `Zotero-Server-ID` header. Local write " +
        "support requires Zotero 10 or newer; see the README.",
    );
  }
  cachedServerId = id;
  return id;
}

/** Force a refetch on the next `getServerId()` call (used after a 412). */
function invalidateServerId(): void {
  cachedServerId = undefined;
}

function buildUrl(path: string, query?: QueryParams): string {
  const url = new URL(API_CONFIG.baseUrl.replace(/\/$/, "") + path);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      const values = Array.isArray(value) ? value : [value];
      for (const v of values) {
        if (v === undefined) continue;
        url.searchParams.append(key, String(v));
      }
    }
  }
  return url.toString();
}

function parseIntHeader(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (raw === null) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isNaN(n) ? undefined : n;
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const contentType = response.headers.get("Content-Type") ?? "";
  const text = await response.text();
  if (text.length === 0) return null;
  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text; // fall back to the raw payload if the server mislabels it
    }
  }
  return text; // bibtex / ris / keys / bib output, etc.
}

export async function request<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<ZoteroResponse<T>> {
  const method = options.method ?? "GET";
  const authMode: AuthMode =
    options.auth ?? (WRITE_METHODS.has(method) ? "required" : "none");

  const headers: Record<string, string> = {
    "Zotero-API-Version": "3",
    ...options.headers,
  };

  if (authMode !== "none") {
    if (API_CONFIG.apiKey) {
      headers["Zotero-API-Key"] = API_CONFIG.apiKey;
    } else if (authMode === "required") {
      throw new Error(
        `A local API key is required for ${method} ${path}. Run the "authorize" tool, ` +
          `approve the prompt in Zotero, then set "apiKey" in src/config.ts.`,
      );
    }
  }

  let bodyInit: string | undefined;
  if (options.body !== undefined) {
    if (typeof options.body === "string") {
      bodyInit = options.body;
    } else {
      bodyInit = JSON.stringify(options.body);
      headers["Content-Type"] ??= "application/json";
    }
  }

  // Resolve the Zotero-Server-ID (Zotero 10+). Writes require it; reads send it too so we
  // detect a switched instance early. The bootstrap call (noServerId) skips it.
  if (!options.noServerId) {
    try {
      const id = await getServerId();
      headers["Zotero-Server-ID"] = id;
    } catch {
      // On Zotero <10 there is no server ID; reads must still work without it.
      if (WRITE_METHODS.has(method)) throw new Error(
        "Could not determine the Zotero-Server-ID required for write requests. " +
          "Local write support requires Zotero 10 or newer.",
      );
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_CONFIG.timeout);

  const init: RequestInit = { method, headers, signal: controller.signal };
  if (bodyInit !== undefined) init.body = bodyInit;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), init);
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(
        `Request to ${path} timed out after ${API_CONFIG.timeout} ms. Is Zotero running with ` +
          `the local API enabled? You can raise "timeout" in src/config.ts.`,
      );
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not reach the Zotero local API at ${API_CONFIG.baseUrl} (${reason}). ` +
        `Make sure Zotero is running and the local API is enabled.`,
    );
  } finally {
    clearTimeout(timer);
  }

  // Capture the server ID from any response (keeps the cache fresh on reads).
  const responseServerId = response.headers.get("Zotero-Server-ID");
  if (responseServerId) cachedServerId = responseServerId;

  // 412 Precondition Failed: our cached server ID belongs to a different Zotero instance.
  // Discard it, refetch, and retry the request once with the fresh ID.
  if (response.status === 412 && !options.noServerId && !options._retried412) {
    invalidateServerId();
    return request<T>(path, { ...options, _retried412: true });
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).trim();
    throw new Error(
      `Zotero API error ${response.status} ${response.statusText} for ${method} ${path}` +
        (detail ? `: ${detail.slice(0, 500)}` : ""),
    );
  }

  const data = (await readBody(response)) as T;
  return {
    data,
    status: response.status,
    headers: response.headers,
    totalResults: parseIntHeader(response.headers, "Total-Results"),
    lastModifiedVersion: parseIntHeader(response.headers, "Last-Modified-Version"),
  };
}

// Convenience wrappers. Each returns the full ZoteroResponse so callers can read headers.
export const get = <T = unknown>(path: string, query?: QueryParams) =>
  request<T>(path, query === undefined ? {} : { query });

export const post = <T = unknown>(
  path: string,
  body?: unknown,
  options: RequestOptions = {},
) => request<T>(path, { ...options, method: "POST", body });

export const put = <T = unknown>(
  path: string,
  body?: unknown,
  options: RequestOptions = {},
) => request<T>(path, { ...options, method: "PUT", body });

export const patch = <T = unknown>(
  path: string,
  body?: unknown,
  options: RequestOptions = {},
) => request<T>(path, { ...options, method: "PATCH", body });

export const del = <T = unknown>(path: string, options: RequestOptions = {}) =>
  request<T>(path, { ...options, method: "DELETE" });
