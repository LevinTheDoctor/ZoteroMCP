// src/config.example.ts
//
// Copy this file to `src/config.ts` and adjust the values to match your Zotero setup.
// `src/config.ts` is gitignored so your personal API key never ends up in version control.

export const API_CONFIG = {
  // Base URL of the Zotero local API (see Zotero → Settings → Advanced → "Allow other
  // applications on this computer to communicate with Zotero"). Do NOT include a trailing slash.
  baseUrl: "http://localhost:23119/api",

  // Library to talk to. For the local API this is the locally logged-in user: use "users/0"
  // (or "users/<your-numeric-id>"). Group libraries use "groups/<groupID>".
  userPrefix: "users/0",

  // Local API key for WRITE requests (create/update/delete). Requires a Zotero version with
  // local write support. Leave empty for read-only use; fill it in after running the
  // `authorize` tool and approving the prompt in Zotero.
  apiKey: "",

  // Request timeout in milliseconds. Raise this if you have a very large library.
  timeout: 30000,
};
