// src/api.ts
//
// Thin, typed wrappers around the Zotero local API endpoints. Read helpers accept an optional
// `ReadParams` object (search/format/pagination). Write helpers (Zotero write support required)
// handle the version headers the API needs to avoid 412 Precondition Failed errors.
//
// Every function returns the full `ZoteroResponse` so callers can inspect headers such as
// `Total-Results` and `Last-Modified-Version`.

import { API_CONFIG } from "./config.js";
import { get, post, put, patch, del, request } from "./requestbuilder.js";
import type { QueryParams, QueryValue } from "./requestbuilder.js";

// All library-scoped endpoints live under the user (or group) prefix, e.g. "/users/0".
const prefix = `/${API_CONFIG.userPrefix}`;

// Shared read parameters. The index signature keeps this assignable to QueryParams and lets
// callers pass through any additional query parameter the API supports.
export interface ReadParams {
  [key: string]: QueryValue | QueryValue[] | undefined;
  format?: string; // json (default), atom, bib, keys, versions, or an export format
  include?: string; // for format=json: data, bib, citation, <export formats> (comma-separated)
  content?: string; // for format=atom
  style?: string; // CSL style name for bib/citation
  locale?: string; // CSL locale, e.g. en-US
  q?: string; // quick search
  qmode?: string; // titleCreatorYear | everything (items); contains | startsWith (tags)
  itemType?: string; // search syntax, e.g. "book || journalArticle", "-attachment"
  tag?: string | string[]; // tag search syntax; an array is ANDed
  itemKey?: string; // comma-separated item keys (max 50)
  collectionKey?: string; // comma-separated collection keys
  since?: number; // library version, for incremental sync
  sort?: string;
  direction?: string; // asc | desc
  limit?: number;
  start?: number;
  includeTrashed?: number; // 0 | 1
}

const enc = encodeURIComponent;

// ---------------------------------------------------------------------------
// Collections (read)
// ---------------------------------------------------------------------------
export const getCollections = (params: ReadParams = {}) =>
  get(`${prefix}/collections`, params);
export const getCollectionsTop = (params: ReadParams = {}) =>
  get(`${prefix}/collections/top`, params);
export const getCollectionByKey = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/collections/${enc(key)}`, params);
export const getSubcollectionsByKey = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/collections/${enc(key)}/collections`, params);
export const getCollectionItems = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/collections/${enc(key)}/items`, params);
export const getCollectionItemsTop = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/collections/${enc(key)}/items/top`, params);
export const getCollectionTags = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/collections/${enc(key)}/tags`, params);

// ---------------------------------------------------------------------------
// Items (read). Search is `getItems` with q / itemType / tag / qmode parameters.
// ---------------------------------------------------------------------------
export const getItems = (params: ReadParams = {}) => get(`${prefix}/items`, params);
export const getItemsTop = (params: ReadParams = {}) => get(`${prefix}/items/top`, params);
export const getTrash = (params: ReadParams = {}) => get(`${prefix}/items/trash`, params);
export const getItemByKey = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/items/${enc(key)}`, params);
export const getItemChildren = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/items/${enc(key)}/children`, params);
export const getPublicationsItems = (params: ReadParams = {}) =>
  get(`${prefix}/publications/items`, params);

// ---------------------------------------------------------------------------
// Tags (read)
// ---------------------------------------------------------------------------
export const getTags = (params: ReadParams = {}) => get(`${prefix}/tags`, params);
export const getTagByName = (name: string, params: ReadParams = {}) =>
  get(`${prefix}/tags/${enc(name)}`, params);
export const getItemTags = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/items/${enc(key)}/tags`, params);
export const getItemsTags = (params: ReadParams = {}) =>
  get(`${prefix}/items/tags`, params);

// ---------------------------------------------------------------------------
// Saved searches (read). `getSearchItems` is a local-API convenience that returns the items
// matching a saved search.
// ---------------------------------------------------------------------------
export const getSearches = (params: ReadParams = {}) => get(`${prefix}/searches`, params);
export const getSearchByKey = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/searches/${enc(key)}`, params);
export const getSearchItems = (key: string, params: ReadParams = {}) =>
  get(`${prefix}/searches/${enc(key)}/items`, params);

// ---------------------------------------------------------------------------
// Full-text content (read)
// ---------------------------------------------------------------------------
// The local /fulltext endpoint requires a `since` value; default to 0 to return everything.
export const getFulltext = (since = 0) => get(`${prefix}/fulltext`, { since });
export const getItemFulltext = (key: string) =>
  get(`${prefix}/items/${enc(key)}/fulltext`);

// ---------------------------------------------------------------------------
// Item-type / field metadata (read). These endpoints are library-independent (no prefix) and
// return names localized to the user's Zotero locale.
// ---------------------------------------------------------------------------
export const getItemTypes = () => get(`/itemTypes`);
export const getItemFields = () => get(`/itemFields`);
export const getItemTypeFields = (itemType: string) =>
  get(`/itemTypeFields`, { itemType });
export const getItemTypeCreatorTypes = (itemType: string) =>
  get(`/itemTypeCreatorTypes`, { itemType });
export const getCreatorFields = () => get(`/creatorFields`);

// ---------------------------------------------------------------------------
// Export / citation (read). `format` accepts bibtex, biblatex, ris, csljson, mods, tei, csv,
// coins, rdf_*, and the formatted "bib" / "citation" outputs (which use style/locale).
// ---------------------------------------------------------------------------
export const exportItems = (
  itemKeys: string[],
  format: string,
  extra: { style?: string | undefined; locale?: string | undefined } = {},
) => {
  const query: QueryParams = { itemKey: itemKeys.join(","), format };
  if (extra.style !== undefined) query.style = extra.style;
  if (extra.locale !== undefined) query.locale = extra.locale;
  return get(`${prefix}/items`, query);
};

export const getBibliography = (
  itemKeys: string[],
  style?: string,
  locale?: string,
) => exportItems(itemKeys, "bib", { style, locale });

// ---------------------------------------------------------------------------
// Groups (read). Local group metadata is read-only and limited to identification.
// ---------------------------------------------------------------------------
export const getGroups = () => get(`${prefix}/groups`);

// ===========================================================================
// Write operations. Require a configured `apiKey` and a Zotero version with local write
// support. Version headers are fetched automatically to avoid 412 Precondition Failed.
// ===========================================================================

// A client-generated unique token lets a POST create succeed without first reading the library
// version, while still guarding against accidental duplicate submissions.
function newWriteToken(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

async function getLibraryVersion(): Promise<number> {
  const res = await get(`${prefix}/items`, { limit: 1, format: "keys" });
  if (res.lastModifiedVersion === undefined) {
    throw new Error("Could not read the current library version from Zotero.");
  }
  return res.lastModifiedVersion;
}

async function getObjectVersion(
  kind: "items" | "collections",
  key: string,
): Promise<number> {
  const res = await get<{ version?: unknown }>(`${prefix}/${kind}/${enc(key)}`);
  if (res.lastModifiedVersion !== undefined) return res.lastModifiedVersion;
  const data = res.data;
  if (data && typeof data === "object" && typeof data.version === "number") {
    return data.version;
  }
  throw new Error(`Could not read the current version of ${kind} ${key}.`);
}

// Local write authorization (Zotero 10+). The client POSTs its application name to
// `/local/authorize`; Zotero shows a confirmation dialog and, on approval, returns a key.
// The `Zotero-Server-ID` header required for this write is attached automatically by the
// request builder. The returned key is single-use unless the user picks "Always Allow"
// (`remember: true`); callers should be prepared to re-authorize on a `401` from a write.
export interface AuthorizeResponse {
  key: string;
  remember: boolean;
}

export const authorizeLocal = (appName: string) =>
  request<AuthorizeResponse>(`/local/authorize`, {
    method: "POST",
    body: { appName },
    auth: "none",
  });

// Items ---------------------------------------------------------------------
export const createItems = (items: unknown[]) =>
  post(`${prefix}/items`, items, {
    headers: { "Zotero-Write-Token": newWriteToken() },
  });

export const updateItem = async (
  key: string,
  data: Record<string, unknown>,
  version?: number,
) => {
  const v = version ?? (await getObjectVersion("items", key));
  return patch(`${prefix}/items/${enc(key)}`, data, {
    headers: { "If-Unmodified-Since-Version": String(v) },
  });
};

export const deleteItems = async (keys: string[]) => {
  const version = await getLibraryVersion();
  return del(`${prefix}/items`, {
    query: { itemKey: keys.join(",") },
    headers: { "If-Unmodified-Since-Version": String(version) },
  });
};

// Collections ---------------------------------------------------------------
export const createCollections = (collections: unknown[]) =>
  post(`${prefix}/collections`, collections, {
    headers: { "Zotero-Write-Token": newWriteToken() },
  });

export const updateCollection = async (
  key: string,
  data: Record<string, unknown>,
  version?: number,
) => {
  const v = version ?? (await getObjectVersion("collections", key));
  return put(`${prefix}/collections/${enc(key)}`, { ...data, key, version: v });
};

export const deleteCollections = async (keys: string[]) => {
  const version = await getLibraryVersion();
  return del(`${prefix}/collections`, {
    query: { collectionKey: keys.join(",") },
    headers: { "If-Unmodified-Since-Version": String(version) },
  });
};

// Tags ----------------------------------------------------------------------
export const deleteTags = async (tags: string[]) => {
  const version = await getLibraryVersion();
  return del(`${prefix}/tags`, {
    query: { tag: tags.join(" || ") },
    headers: { "If-Unmodified-Since-Version": String(version) },
  });
};
