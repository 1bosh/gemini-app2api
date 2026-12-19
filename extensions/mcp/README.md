<p align="center">
  <img src="https://raw.githubusercontent.com/ShawTim/gemini-app2api/main/extensions/antigravity/assets/logo.png" alt="mcp-gemini-app" width="112" />
</p>

# mcp-gemini-app

[![npm](https://img.shields.io/npm/v/mcp-gemini-app?logo=npm&label=mcp-gemini-app)](https://www.npmjs.com/package/mcp-gemini-app)

Zero-dependency local **MCP (Model Context Protocol)** server for Google Gemini over direct HTTP/2 (`stdio` transport — no public domain, no local server port, no Docker, and zero external npm dependencies).

Give **Claude Code**, **Cursor**, **Codex**, **OpenCode**, **Antigravity**, or any MCP-compatible client direct access to your Google Gemini subscription (**AI Pro**, **AI Ultra**, **AI Plus**, or **Free**) for 256k second-opinion reviews, multimodal image inspection, native Nano Banana image generation/editing, native Lyria 3.5 music generation, native Veo video generation, Google Search grounding with verified citations, interactive MCP App account/settings UI, and live quota checks.

## Tools Exposed

| Tool | Description |
|---|---|
| `ask_gemini` | Ask Gemini (`gemini-neon`, `gemini-carbon` (eligible Google AI Pro / Ultra accounts), `gemini-helium`, `gemini-helium-low` (fast, fixed low thinking, ignores `thinking_level`), `gemini-flash-lite`, or `gemini-auto`) with optional `system` instructions, `thinking_level` (`0`–`2` or `off`–`high`; ignored by `gemini-helium-low` and `gemini-auto`), and up to 16 PNG/JPEG/WebP/GIF images (`path` or `data:` URL; GIFs pass through unchanged with upstream first-frame handling). When `model` is omitted, uses the configured Worker Default Model (or automatic plan-aware default). |
| `gemini_search` | Run a Google Search-grounded query via Gemini Auto (`native_search`, temporary chat) and return the answer with a verified Markdown `Sources` list. |
| `gemini_generate_image` | Generate or edit images natively via Google Nano Banana (`aspect_ratio`, optional `quality`: `"auto"` / `"high"` / `"hd"` / `"standard"` for account tier routing, not a resolution guarantee, up to 4 reference `images`, and optional create-only `output_path`). |
| `gemini_generate_music` | Generate full original music tracks natively via Google Lyria 3.5 (`format`: `mp3` or `mp4` with album art, optional `include_cover`, and create-only `output_path` / `cover_output_path`). |
| `gemini_generate_video` | Generate original MP4 videos or animated GIFs natively via Google Veo (`format`: `mp4` default or `gif`; `aspect_ratio`: `16:9` or `9:16`; optional up to `3` reference `images` for I2V/R2V, `include_thumbnail`, and create-only `output_path` / `thumbnail_output_path`; requires AI Plus / Pro / Ultra; uses a non-temporary conversation for async polling with best-effort `DeleteConversation` cleanup — cleanup failures are reported via `_meta.conversationCleanedUp: false` without discarding the output). |
| `gemini_youtube` *(opt-in)* | Watch and analyze a public YouTube video via Google native `youtube_tool` with best-effort post-turn `DeleteConversation` cleanup. **Off by default** — enable with `GEMINI_MCP_NATIVE_YOUTUBE=1`, `--enable-youtube`, or the interactive settings panel. |
| `gemini_quota` | Check your Google Gemini subscription tier (`Free`, `AI Plus`, `AI Pro`, `AI Ultra`) and remaining quota windows. |
| `gemini_account` | Open the interactive MCP App Account & Settings panel (Google OAuth sign-in/out, signed-in account email, Gemini Terms acceptance, profile-scoped Tool Routing switches, Worker Default Model selector, live quota windows, and the chat-privacy reminder with Gemini History status) or check/manage account state. |

> **Opt-in risk note for `gemini_youtube`**: Google's upstream protocol has no YouTube-only scope; each `gemini_youtube` turn temporarily disables `temporaryChat` with global native tools enabled. `mcp-gemini-app` rejects and withholds any response reporting non-YouTube tools and runs best-effort `DeleteConversation` cleanup afterward, but it cannot prevent Google server-side from attempting connected personal Workspace extensions (e.g. Gmail/Drive) under prompt injection, and a cleanup network failure can leave that conversation in Gemini history (`conversationCleanedUp: false`). Only opt in for trusted clients, or disable personal Workspace extensions / use a dedicated Google account.

## Chat Privacy & Gemini History

> **Your chats can be saved by Google.** Explicit `gemini-neon`, `gemini-helium` and `gemini-carbon` turns — and any ordinary chat that falls back to them — run as **normal Gemini conversations, not temporary chats**. Google may store your prompts, code and tool results in **Gemini History** on the signed-in Google account.

- **Use a dedicated Google account** for coding agents instead of your primary personal account.
- **Turn Gemini History off** for that account: in the Gemini App panel (Direct OAuth) or at [Google Gemini Activity](https://myactivity.google.com/product/gemini) → **Turn off** (choose *Turn off*, not *Turn off and delete history*, to keep existing chats).
- Turning history off **does not delete existing chats**, some connected apps may stop working, and Google may still retain data. The setting affects the whole Google account. Gemini **Memory** is a separate Google setting that this tool never changes.

The reminder is rendered in **EN / 繁體中文 / 简体中文** in the Gemini App panel for **both** brand-new sign-ins and already signed-in users after an upgrade. It lives only in the MCP App UI resource: it never appears in model-visible tool text/JSON, and never touches MCP `stdio` framing.

### Managing Gemini History from the panel (Direct OAuth only)

- **Check history setting** reads a single boolean: `On`, `Off`, or `Unknown` (Google reported no saved preference). Reads are throttled to one per 30 seconds and are **never** triggered by generation requests, panel polling, tool listing or startup. Each account RPC stays inside the shared 15-second per-call transport cap (a write + its read-back share a 30-second overall deadline).
- **Turn off history / Turn on history** needs an explicit click **and** a second in-panel confirmation that carries the full snapshot: `expected_account_epoch`, `expected_server_instance_id` and the observed `expected_history_enabled`. A write is refused with `HISTORY_CHECK_REQUIRED` unless a check already succeeded for **that** account epoch and server instance and still reports the observed value — no blind, stale or unknown mutations. A change is only reported as successful after a Google read-back returns the requested value; a failed, timed-out or mismatched write returns `HISTORY_UPDATE_UNCONFIRMED` and is **never retried automatically** — check [Google Gemini Activity](https://myactivity.google.com/product/gemini) before trying again.
- History state is memory-only for the current server run and Direct account epoch. It is dropped on account change/sign-out/restart and is never written to `settings.json`.
- No model-callable tool can read or change Gemini History: both actions live behind the app-UI-only `gemini_account_ui_action` boundary (`_meta.ui.visibility: ["app"]`), and `gemini_account`/`gemini_quota` results stay history-free.
- **Only connect this server to an MCP host you trust that honours app-only tool visibility** (MCP Apps / `_meta.ui.visibility: ["app"]`). Server-side gating only blocks clients that do not declare the MCP UI capability; a host that never renders the panel, or that ignores app-only visibility and lets a model invoke every listed tool, would expose `gemini_account_ui_action`. There is no cryptographic separation between a model and an app-only tool — the boundary is host-enforced.
- **Gateway mode never reads or changes a Google account.** Pool accounts belong to the Gateway: ask your Gateway administrator to check or turn off Gemini History for every account in the Gateway **Admin Panel → Accounts**. In Gateway mode the panel only shows that guidance.
- `npx mcp-gemini-app login` prints the same reminder on **stderr** after sign-in, so stdout stays one machine-readable line for pipelines/JSON (and MCP `stdio` framing is never touched). Headless `agy` UI-less surfaces get no injected reminder — manage history on the Google Gemini Activity page linked above.

## Quick Start (100% Local `stdio`)

### 1. Sign in once with Google OAuth

```bash
npx -y mcp-gemini-app login
```

On a headless VPS / remote SSH box, use manual callback paste:

```bash
npx -y mcp-gemini-app login --remote
```

Credentials are saved locally with `0600` permissions at `~/.gemini-app2api-mcp/auth.json`. Completing `mcp-gemini-app login` also submits acceptance of native Google Gemini Terms of Service (disclosed in the login prompt; pass `--no-accept-terms` for sign-in only) and prints the chat-privacy reminder (EN / 繁體中文 / 简体中文) to **stderr**: Neon / Helium / Carbon chats are ordinary Gemini chats, so prefer a dedicated Google account and turn Gemini History off.

### 2. Register in your MCP client

#### Claude Code
```bash
claude mcp add gemini-app -- npx -y mcp-gemini-app
```

#### Cursor / Windsurf / Antigravity / Claude Desktop (`mcp.json`)
```json
{
  "mcpServers": {
    "gemini-app": {
      "command": "npx",
      "args": ["-y", "mcp-gemini-app"]
    }
  }
}
```

## CLI Utilities

```bash
npx -y mcp-gemini-app status   # Check auth status & token validity
npx -y mcp-gemini-app quota    # Print subscription tier & remaining quota
npx -y mcp-gemini-app logout   # Remove locally stored credentials
```

## Bridge runtime updates

The app-only **Check npm** action compares the installed `mcp-gemini-app` version with its public npm `latest` metadata. Enable automatic checks with `GEMINI_APP_CHECK_UPDATES=1` in the MCP server environment. Checks run when the panel opens and daily while visible, with a 24-hour in-process cache. No automatic installation or Google login is involved. Use your package manager or change the npx package to `mcp-gemini-app@latest` and restart the MCP server when idle.

## Environment Variables & Flags

- `--profile <name>`: Isolate persisted feature routing toggles and Worker Default Model settings per client profile in `settings.json` (e.g. `--profile antigravity`; default: `default`).
- `--enable-youtube`: Opt in and expose `gemini_youtube` for this session.
- `GEMINI_MCP_HOME`: Override credential & settings directory (default: `~/.gemini-app2api-mcp`).
- `GEMINI_MCP_AUTH_PATH`: Explicit path to `auth.json` (also supports pointing at an existing Pi or CLI `auth.json` read-only).
- `GEMINI_MCP_SETTINGS_PATH`: Explicit path to profile-scoped `settings.json` (default: `~/.gemini-app2api-mcp/settings.json`).
- `GEMINI_MCP_NATIVE_YOUTUBE`: Set to `1` to opt in and expose `gemini_youtube` (default: `0` / disabled).
- `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`: Standard outbound HTTP(S) proxy tunneling.

## Requirements

- Node.js `>= 22.0.0`

## Disclaimer & License

Independent open-source community project, not affiliated with Google. See [DISCLAIMER.md](DISCLAIMER.md) and [LICENSE](LICENSE).
