#!/usr/bin/env node
// src/index.ts
//
// MCP server exposing the Zotero local API to MCP clients (e.g. Claude Desktop). Read tools are
// always available; write tools require a configured `apiKey` (see config.ts) and a Zotero
// version with local write support.

import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as api from "./api.js";
import type { ReadParams } from "./api.js";
import type { QueryValue } from "./requestbuilder.js";

const server = new McpServer({
  name: "zoteromcp",
  version: "0.2.0",
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Format a successful payload as a text tool result. Strings (bibtex/ris/keys/…) pass through;
// everything else is pretty-printed JSON.
function ok(data: unknown) {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: "text" as const, text }] };
}

// Turn a thrown error into a model-visible error result instead of crashing the server.
function fail(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

// Run an api call and format its ZoteroResponse. When a total-results count is available it is
// surfaced alongside the data so the model knows whether results were truncated.
async function run(fn: () => Promise<{ data: unknown; totalResults: number | undefined }>) {
  try {
    const res = await fn();
    if (res.totalResults !== undefined && Array.isArray(res.data)) {
      return ok({ totalResults: res.totalResults, results: res.data });
    }
    return ok(res.data);
  } catch (err) {
    return fail(err);
  }
}

// Read-query parameter keys we forward from tool arguments to the API.
const READ_KEYS = [
  "format", "include", "content", "style", "locale", "q", "qmode", "itemType",
  "tag", "itemKey", "collectionKey", "since", "sort", "direction", "limit",
  "start", "includeTrashed",
] as const;

function readParams(args: Record<string, unknown>): ReadParams {
  const params: ReadParams = {};
  for (const key of READ_KEYS as readonly string[]) {
    const value = args[key];
    if (value !== undefined) params[key] = value as QueryValue | QueryValue[];
  }
  return params;
}

// ---------------------------------------------------------------------------
// Reusable input-schema field groups
// ---------------------------------------------------------------------------
const pagination = {
  limit: z.number().int().positive().optional()
    .describe("Maximum number of results to return."),
  start: z.number().int().nonnegative().optional()
    .describe("Result offset for pagination."),
  sort: z.string().optional()
    .describe("Sort field, e.g. dateModified, dateAdded, title, creator, date, itemType."),
  direction: z.enum(["asc", "desc"]).optional().describe("Sort direction."),
};

const search = {
  q: z.string().optional().describe("Quick search text."),
  qmode: z.enum(["titleCreatorYear", "everything"]).optional()
    .describe("Quick search mode (default: titleCreatorYear)."),
  itemType: z.string().optional()
    .describe('Item-type filter, e.g. "book || journalArticle" or "-attachment".'),
  tag: z.string().optional().describe('Tag filter, e.g. "todo" or "-archived".'),
};

const formatFields = {
  format: z.string().optional()
    .describe("Output format: json (default), atom, keys, versions, or an export format " +
      "(bibtex, biblatex, ris, csljson, mods, tei, csv, coins, bib, citation)."),
  include: z.string().optional()
    .describe('For json output: comma-separated extras such as "bib", "citation", "data".'),
  style: z.string().optional()
    .describe("CSL style for bib/citation output, e.g. apa or chicago-note-bibliography."),
  locale: z.string().optional().describe("CSL locale for bib/citation output, e.g. en-US."),
};

// ===========================================================================
// Read tools — Collections
// ===========================================================================
server.registerTool(
  "list_collections",
  {
    title: "List collections",
    description: "List all collections in the library.",
    inputSchema: { ...pagination },
  },
  async (args) => run(() => api.getCollections(readParams(args))),
);

server.registerTool(
  "list_collections_top",
  {
    title: "List top-level collections",
    description: "List only top-level collections (no parent).",
    inputSchema: { ...pagination },
  },
  async (args) => run(() => api.getCollectionsTop(readParams(args))),
);

server.registerTool(
  "get_collection",
  {
    title: "Get collection",
    description: "Get a single collection by its key.",
    inputSchema: { key: z.string().describe("The Zotero collection key.") },
  },
  async ({ key }) => run(() => api.getCollectionByKey(key)),
);

server.registerTool(
  "list_subcollections",
  {
    title: "List subcollections",
    description: "List the direct child collections of a collection.",
    inputSchema: { key: z.string().describe("The parent collection key.") },
  },
  async ({ key }) => run(() => api.getSubcollectionsByKey(key)),
);

server.registerTool(
  "get_collection_items",
  {
    title: "Get items in a collection",
    description: "List items in a collection (supports search, sorting, pagination, formats).",
    inputSchema: {
      key: z.string().describe("The collection key."),
      ...search,
      ...pagination,
      ...formatFields,
    },
  },
  async (args) => run(() => api.getCollectionItems(args.key, readParams(args))),
);

server.registerTool(
  "get_collection_items_top",
  {
    title: "Get top-level items in a collection",
    description: "List only top-level items in a collection (excludes child items).",
    inputSchema: { key: z.string().describe("The collection key."), ...search, ...pagination },
  },
  async (args) => run(() => api.getCollectionItemsTop(args.key, readParams(args))),
);

server.registerTool(
  "get_collection_tags",
  {
    title: "Get tags in a collection",
    description: "List the tags used by items in a collection.",
    inputSchema: { key: z.string().describe("The collection key."), ...pagination },
  },
  async (args) => run(() => api.getCollectionTags(args.key, readParams(args))),
);

// ===========================================================================
// Read tools — Items & search
// ===========================================================================
server.registerTool(
  "search_items",
  {
    title: "Search / list items",
    description:
      "Search the library by text (q), item type, and/or tag. With no filters it lists all " +
      "items. Supports sorting, pagination, and export formats.",
    inputSchema: { ...search, ...pagination, ...formatFields },
  },
  async (args) => run(() => api.getItems(readParams(args))),
);

server.registerTool(
  "list_items_top",
  {
    title: "List top-level items",
    description: "List only top-level items (excludes attachments/notes that are children).",
    inputSchema: { ...search, ...pagination },
  },
  async (args) => run(() => api.getItemsTop(readParams(args))),
);

server.registerTool(
  "list_trash",
  {
    title: "List trashed items",
    description: "List items currently in the trash.",
    inputSchema: { ...pagination },
  },
  async (args) => run(() => api.getTrash(readParams(args))),
);

server.registerTool(
  "get_item",
  {
    title: "Get item",
    description: "Get a single item by its key. Use `format`/`include` to export it.",
    inputSchema: { key: z.string().describe("The Zotero item key."), ...formatFields },
  },
  async (args) => run(() => api.getItemByKey(args.key, readParams(args))),
);

server.registerTool(
  "get_item_children",
  {
    title: "Get item children",
    description: "List the child items (notes/attachments) of an item.",
    inputSchema: { key: z.string().describe("The parent item key."), ...pagination },
  },
  async (args) => run(() => api.getItemChildren(args.key, readParams(args))),
);

server.registerTool(
  "list_publications",
  {
    title: "List My Publications",
    description: "List items in the user's My Publications collection.",
    inputSchema: { ...pagination },
  },
  async (args) => run(() => api.getPublicationsItems(readParams(args))),
);

// ===========================================================================
// Read tools — Tags
// ===========================================================================
server.registerTool(
  "list_tags",
  {
    title: "List tags",
    description: "List all tags in the library.",
    inputSchema: {
      q: z.string().optional().describe("Filter tags by name."),
      qmode: z.enum(["contains", "startsWith"]).optional()
        .describe("How `q` matches tag names (default: contains)."),
      ...pagination,
    },
  },
  async (args) => run(() => api.getTags(readParams(args))),
);

server.registerTool(
  "get_item_tags",
  {
    title: "Get item tags",
    description: "List the tags on a specific item.",
    inputSchema: { key: z.string().describe("The item key.") },
  },
  async ({ key }) => run(() => api.getItemTags(key)),
);

// ===========================================================================
// Read tools — Saved searches
// ===========================================================================
server.registerTool(
  "list_searches",
  {
    title: "List saved searches",
    description: "List the user's saved searches.",
    inputSchema: {},
  },
  async () => run(() => api.getSearches()),
);

server.registerTool(
  "get_search",
  {
    title: "Get saved search",
    description: "Get a saved search definition by its key.",
    inputSchema: { key: z.string().describe("The saved search key.") },
  },
  async ({ key }) => run(() => api.getSearchByKey(key)),
);

server.registerTool(
  "get_search_items",
  {
    title: "Get saved-search results",
    description: "List the items that match a saved search (local API feature).",
    inputSchema: { key: z.string().describe("The saved search key."), ...pagination },
  },
  async (args) => run(() => api.getSearchItems(args.key, readParams(args))),
);

// ===========================================================================
// Read tools — Full text
// ===========================================================================
server.registerTool(
  "get_fulltext",
  {
    title: "Get full-text versions",
    description: "List full-text content versions across the library (optionally since a version).",
    inputSchema: {
      since: z.number().int().optional().describe("Only return items changed since this library version."),
    },
  },
  async ({ since }) => run(() => api.getFulltext(since)),
);

server.registerTool(
  "get_item_fulltext",
  {
    title: "Get item full text",
    description: "Get the indexed full-text content of an attachment item.",
    inputSchema: { key: z.string().describe("The attachment item key.") },
  },
  async ({ key }) => run(() => api.getItemFulltext(key)),
);

// ===========================================================================
// Read tools — Item-type / field metadata
// ===========================================================================
server.registerTool(
  "list_item_types",
  { title: "List item types", description: "List all available Zotero item types.", inputSchema: {} },
  async () => run(() => api.getItemTypes()),
);

server.registerTool(
  "list_item_fields",
  { title: "List item fields", description: "List all available item fields.", inputSchema: {} },
  async () => run(() => api.getItemFields()),
);

server.registerTool(
  "list_item_type_fields",
  {
    title: "List fields for an item type",
    description: "List the valid fields for a given item type.",
    inputSchema: { itemType: z.string().describe("An item type, e.g. book or journalArticle.") },
  },
  async ({ itemType }) => run(() => api.getItemTypeFields(itemType)),
);

server.registerTool(
  "list_item_type_creator_types",
  {
    title: "List creator types for an item type",
    description: "List the valid creator types (author, editor, …) for a given item type.",
    inputSchema: { itemType: z.string().describe("An item type, e.g. book or journalArticle.") },
  },
  async ({ itemType }) => run(() => api.getItemTypeCreatorTypes(itemType)),
);

server.registerTool(
  "list_creator_fields",
  { title: "List creator fields", description: "List all creator name fields.", inputSchema: {} },
  async () => run(() => api.getCreatorFields()),
);

// ===========================================================================
// Read tools — Export / citation
// ===========================================================================
server.registerTool(
  "export_items",
  {
    title: "Export items",
    description:
      "Export one or more items in a citation/bibliographic format (bibtex, biblatex, ris, " +
      "csljson, mods, tei, csv, coins, bib, citation).",
    inputSchema: {
      itemKeys: z.array(z.string()).min(1).describe("Item keys to export (max 50)."),
      format: z.string().describe("Export format, e.g. bibtex, ris, csljson, bib, citation."),
      style: z.string().optional().describe("CSL style for bib/citation output."),
      locale: z.string().optional().describe("CSL locale for bib/citation output."),
    },
  },
  async ({ itemKeys, format, style, locale }) =>
    run(() => api.exportItems(itemKeys, format, { style, locale })),
);

server.registerTool(
  "get_bibliography",
  {
    title: "Get bibliography",
    description: "Get a formatted bibliography (HTML) for one or more items using a CSL style.",
    inputSchema: {
      itemKeys: z.array(z.string()).min(1).describe("Item keys to include."),
      style: z.string().optional().describe("CSL style, e.g. apa or chicago-note-bibliography."),
      locale: z.string().optional().describe("CSL locale, e.g. en-US."),
    },
  },
  async ({ itemKeys, style, locale }) =>
    run(() => api.getBibliography(itemKeys, style, locale)),
);

// ===========================================================================
// Read tools — Groups
// ===========================================================================
server.registerTool(
  "list_groups",
  {
    title: "List groups",
    description: "List group libraries (read-only local metadata).",
    inputSchema: {},
  },
  async () => run(() => api.getGroups()),
);

// ===========================================================================
// Write tools (require config.apiKey + a Zotero version with local write support)
// ===========================================================================
server.registerTool(
  "authorize",
  {
    title: "Authorize local writes",
    description:
      "Request a local API key for write access (Zotero 10+). Approve the prompt in Zotero, " +
      "then copy the returned key into `apiKey` in src/config.ts. If you choose \"Always Allow\" " +
      "in Zotero the key is reusable; otherwise it is single-use and a `401` from a write means " +
      "you need to authorize again.",
    inputSchema: {
      appName: z.string().default("ZoteroMCP")
        .describe("Application name shown in the Zotero authorization prompt."),
    },
  },
  async ({ appName }) => run(() => api.authorizeLocal(appName)),
);

server.registerTool(
  "create_item",
  {
    title: "Create item",
    description:
      "Create a new item. Provide a Zotero item object; use list_item_types and " +
      "list_item_type_fields to learn valid item types and fields.",
    inputSchema: {
      item: z.record(z.string(), z.unknown())
        .describe('An item object, e.g. { "itemType": "book", "title": "…", "creators": [...] }.'),
    },
  },
  async ({ item }) => run(() => api.createItems([item])),
);

server.registerTool(
  "update_item",
  {
    title: "Update item",
    description:
      "Partially update an item (PATCH). Only include changed fields; pass an empty string or " +
      "array to clear a field. The current version is fetched automatically.",
    inputSchema: {
      key: z.string().describe("The item key to update."),
      data: z.record(z.string(), z.unknown()).describe("The fields to change."),
      version: z.number().int().optional()
        .describe("Expected current version (optional; fetched automatically if omitted)."),
    },
  },
  async ({ key, data, version }) => run(() => api.updateItem(key, data, version)),
);

server.registerTool(
  "delete_items",
  {
    title: "Delete items",
    description: "Delete one or more items by key (up to 50).",
    inputSchema: { keys: z.array(z.string()).min(1).describe("Item keys to delete.") },
  },
  async ({ keys }) => run(() => api.deleteItems(keys)),
);

server.registerTool(
  "create_collection",
  {
    title: "Create collection",
    description: "Create a new collection, optionally nested under a parent collection.",
    inputSchema: {
      name: z.string().describe("The collection name."),
      parentCollection: z.string().optional().describe("Parent collection key, if nesting."),
    },
  },
  async ({ name, parentCollection }) => {
    const collection: Record<string, unknown> = { name };
    if (parentCollection !== undefined) collection.parentCollection = parentCollection;
    return run(() => api.createCollections([collection]));
  },
);

server.registerTool(
  "update_collection",
  {
    title: "Update collection",
    description:
      "Replace a collection's editable fields (PUT). Include the fields to set (e.g. name, " +
      "parentCollection). The current version is fetched automatically.",
    inputSchema: {
      key: z.string().describe("The collection key to update."),
      data: z.record(z.string(), z.unknown()).describe("The collection fields to set."),
      version: z.number().int().optional()
        .describe("Expected current version (optional; fetched automatically if omitted)."),
    },
  },
  async ({ key, data, version }) => run(() => api.updateCollection(key, data, version)),
);

server.registerTool(
  "delete_collections",
  {
    title: "Delete collections",
    description: "Delete one or more collections by key (up to 50).",
    inputSchema: { keys: z.array(z.string()).min(1).describe("Collection keys to delete.") },
  },
  async ({ keys }) => run(() => api.deleteCollections(keys)),
);

server.registerTool(
  "delete_tags",
  {
    title: "Delete tags",
    description: "Delete one or more tags from the library by name (up to 50).",
    inputSchema: { tags: z.array(z.string()).min(1).describe("Tag names to delete.") },
  },
  async ({ tags }) => run(() => api.deleteTags(tags)),
);

// ===========================================================================
// Resources
// ===========================================================================
server.registerResource(
  "collection",
  new ResourceTemplate("zotero://collection/{key}", {
    list: async () => {
      const { data } = await api.getCollections();
      const collections = Array.isArray(data) ? data : [];
      return {
        resources: collections.map((col: any) => ({
          uri: `zotero://collection/${col.key}`,
          name: col.data?.name ?? col.key,
          description: `${col.meta?.numItems ?? 0} items, ${col.meta?.numCollections ?? 0} subcollections`,
        })),
      };
    },
  }),
  { title: "Zotero collection", description: "A Zotero collection and its items." },
  async (uri, { key }) => {
    if (typeof key !== "string") throw new Error("key must be a string");
    const [collection, items] = await Promise.all([
      api.getCollectionByKey(key),
      api.getCollectionItems(key),
    ]);
    return {
      contents: [
        {
          uri: uri.href,
          text: JSON.stringify({ collection: collection.data, items: items.data }, null, 2),
        },
      ],
    };
  },
);

server.registerResource(
  "item",
  new ResourceTemplate("zotero://item/{key}", {
    list: async () => {
      const { data } = await api.getItemsTop({ limit: 100 });
      const items = Array.isArray(data) ? data : [];
      return {
        resources: items.map((item: any) => ({
          uri: `zotero://item/${item.key}`,
          name: item.data?.title ?? item.key,
          description: item.data?.itemType ?? "item",
        })),
      };
    },
  }),
  { title: "Zotero item", description: "A single Zotero item." },
  async (uri, { key }) => {
    if (typeof key !== "string") throw new Error("key must be a string");
    const item = await api.getItemByKey(key);
    return {
      contents: [{ uri: uri.href, text: JSON.stringify(item.data, null, 2) }],
    };
  },
);

// ---------------------------------------------------------------------------
// Start the server over stdio. Diagnostics must go to stderr; stdout is the transport.
// ---------------------------------------------------------------------------
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("ZoteroMCP server running on stdio.");
