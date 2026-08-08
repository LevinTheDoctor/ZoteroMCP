# Zotero MCP

> Connect Zotero to Claude (or any MCP client) through a local MCP server and work with your
> reference library directly — search, read, cite, export, and (optionally) create, update, and
> delete items.

This server talks to Zotero's **local HTTP API** (`http://localhost:23119/api`), so your data
never leaves your machine.

---

## Features

- **Search & browse** — search items by text, item type, and tags; browse collections,
  subcollections, tags, trash, and My Publications.
- **Read** — fetch items, their children (notes/attachments), and indexed full text.
- **Cite & export** — formatted bibliographies (any CSL style) and export to BibTeX, BibLaTeX,
  RIS, CSL-JSON, MODS, TEI, CSV, and more.
- **Saved searches** — list saved searches and the items that match them.
- **Metadata** — list item types, fields, and creator types.
- **Write (optional)** — create/update/delete items and collections and delete tags. Requires
  **Zotero 10+** and a local API key (see [Write access](#write-access)).

---

## Prerequisites

- [Zotero](https://www.zotero.org/) installed and running, with the local API enabled.
- [Node.js](https://nodejs.org/) 20 or newer (check with `node --version`).
- This project cloned locally.

> **Read** access works on any Zotero with the local API (Zotero 7+). **Write** access
> requires **Zotero 10 or newer** — local write support and the `POST /api/local/authorize`
> endpoint were introduced in Zotero 10. On Zotero 9 and earlier, write tools are unavailable.

---

## Step 1 – Enable the Local API in Zotero

1. Open **Zotero**.
2. Open **Settings/Preferences** (`Cmd + ,` on macOS, `Ctrl + ,` on Windows/Linux).
3. Go to **Advanced → Miscellaneous**.
4. Enable **“Allow other applications on this computer to communicate with Zotero.”**

The local API URL is shown there, e.g. `http://localhost:23119/api/`. Note the port if it differs.

---

## Step 2 – Configure the Project

Copy the example config and adjust it:

```bash
cp src/config.example.ts src/config.ts
```

```typescript
// src/config.ts
export const API_CONFIG = {
  baseUrl: "http://localhost:23119/api", // no trailing slash; match your Zotero port
  userPrefix: "users/0",                 // local user (0 or your numeric ID); or "groups/<id>"
  apiKey: "",                            // local API key for WRITE requests (leave empty for read-only)
  timeout: 30000,                        // request timeout in milliseconds
};
```

`src/config.ts` is gitignored, so your key stays out of version control.

---

## Step 3 – Build

```bash
npm install     # once
npm run build   # compiles src/ → dist/
```

Useful scripts:

| Script | Purpose |
|---|---|
| `npm run build` | Compile TypeScript to `dist/`. |
| `npm start` | Run the compiled server (`dist/index.js`). |
| `npm run dev` | Build, then run. |

---

## Step 4 – Register with Claude Desktop

Edit the Claude Desktop config file:

- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Add the server (use the **absolute** path to `dist/index.js`):

```json
{
  "mcpServers": {
    "zotero": {
      "command": "node",
      "args": ["/absolute/path/to/ZoteroMCP/dist/index.js"]
    }
  }
}
```

Restart Claude Desktop. The Zotero tools will appear.

---

## Tools

### Read — collections
| Tool | Description |
|---|---|
| `list_collections` | List all collections. |
| `list_collections_top` | List top-level collections. |
| `get_collection` | Get a collection by key. |
| `list_subcollections` | List a collection's child collections. |
| `get_collection_items` | List items in a collection (search/sort/format). |
| `get_collection_items_top` | List only top-level items in a collection. |
| `get_collection_tags` | List tags used in a collection. |

### Read — items & search
| Tool | Description |
|---|---|
| `search_items` | Search/list items by `q`, `itemType`, and/or `tag` (lists all with no filter). |
| `list_items_top` | List only top-level items. |
| `list_trash` | List items in the trash. |
| `get_item` | Get one item by key (export it with `format`/`include`). |
| `get_item_children` | List an item's child notes/attachments. |
| `list_publications` | List My Publications items. |

### Read — tags, searches, full text
| Tool | Description |
|---|---|
| `list_tags` | List tags (filter with `q`). |
| `get_item_tags` | List the tags on an item. |
| `list_searches` | List saved searches. |
| `get_search` | Get a saved search definition. |
| `get_search_items` | List items matching a saved search. |
| `get_fulltext` | List full-text content versions across the library. |
| `get_item_fulltext` | Get an attachment's indexed full text. |

### Read — metadata
| Tool | Description |
|---|---|
| `list_item_types` | List all item types. |
| `list_item_fields` | List all item fields. |
| `list_item_type_fields` | List valid fields for an item type. |
| `list_item_type_creator_types` | List creator types for an item type. |
| `list_creator_fields` | List creator name fields. |

### Read — export & citation
| Tool | Description |
|---|---|
| `export_items` | Export items to `bibtex`, `biblatex`, `ris`, `csljson`, `mods`, `tei`, `csv`, `coins`, `bib`, `citation`. |
| `get_bibliography` | Formatted HTML bibliography for items using a CSL `style`. |

### Read — groups
| Tool | Description |
|---|---|
| `list_groups` | List group libraries (read-only local metadata). |

### Write (requires `apiKey`)
| Tool | Description |
|---|---|
| `authorize` | Request a local API key for write access. |
| `create_item` | Create a new item. |
| `update_item` | Partially update an item (PATCH); version handled automatically. |
| `delete_items` | Delete items by key (up to 50). |
| `create_collection` | Create a collection (optionally nested). |
| `update_collection` | Update a collection (PUT); version handled automatically. |
| `delete_collections` | Delete collections by key (up to 50). |
| `delete_tags` | Delete tags by name (up to 50). |

### Example prompts

- “Search my Zotero library for items tagged `machine-learning` from 2023.”
- “Export items ABCD1234 and EFGH5678 as BibTeX.”
- “Give me an APA bibliography for everything in my ‘Thesis’ collection.”
- “Create a book titled *Cybernetics* by Norbert Wiener in my library.” *(write)*

---

## Write access

Write operations require a **local API key**, which is separate from a zotero.org web key and is
granted at runtime. Local write support and the `POST /api/local/authorize` endpoint are
available in **Zotero 10 and newer**; on Zotero 9 and earlier, `authorize` returns `404` and
write tools are unavailable.

1. Run the `authorize` tool (or ask Claude to “authorize Zotero writes”).
2. Approve the prompt that appears in Zotero — choose **“Always Allow”** for a reusable key,
   or **“Allow”** for a single-use key.
3. Copy the returned key into `apiKey` in `src/config.ts` and rebuild (`npm run build`).

The key is **single-use** unless you selected “Always Allow” (`remember: true`). If a write
returns `401 Unauthorized`, run `authorize` again to obtain a fresh key. Until a key is
configured, write tools return a clear error and make no changes. Version conflicts (`412`) are
avoided automatically — the server fetches the current version before each update/delete.

> The local API also sends a `Zotero-Server-ID` header identifying the running Zotero instance.
> This server attaches it to write requests automatically (required by Zotero 10) and refreshes
> it on a `412`, so switched instances are handled transparently.

---

## Troubleshooting

| Problem | Likely cause | Fix |
|---|---|---|
| API not reachable / timeouts | Zotero not running or local API disabled | Start Zotero; enable the local API (Step 1). |
| Wrong port | Zotero uses a different port | Update `baseUrl` in `src/config.ts`. |
| Tools not shown in Claude | Wrong path in config | Use the absolute path to `dist/index.js`; restart Claude. |
| `dist/index.js` missing | Not built | Run `npm run build`. |
| Write tools error about API key | No `apiKey` set | Follow [Write access](#write-access). |

---

## Project structure

```
ZoteroMCP/
├── src/
│   ├── index.ts            # MCP server: tool & resource registration
│   ├── api.ts              # Zotero endpoint wrappers (read + write)
│   ├── requestbuilder.ts   # HTTP client (timeout, query, auth, JSON/text)
│   ├── config.ts           # Your local config (gitignored)
│   └── config.example.ts   # Config template to copy
├── dist/                   # Compiled output (created by `npm run build`)
├── package.json
├── tsconfig.json
└── README.md
```

---

## License

[MIT](./LICENSE)
