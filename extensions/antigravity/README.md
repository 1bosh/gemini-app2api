<p align="center">
  <img src="assets/logo.png" alt="agy-gemini-app" width="112" />
</p>

# `agy-gemini-app` — Gemini App Bridge Plugin for Antigravity

Single-account, zero-server Antigravity plugin backed by [`mcp-gemini-app`](../mcp/README.md). Works in **Antigravity App (2.0)**, **Antigravity IDE**, and **`agy` CLI**.

> **Unofficial interoperability research tool.** Not affiliated with or endorsed by Google. Uses official Google OAuth loopback sign-in over native HTTP/2 (zero Chrome cookie or Keychain scraping). See [DISCLAIMER.md](../../DISCLAIMER.md).

## Features

- **Settings & Quota Panel (MCP App)**: Open **Gemini App Bridge** from Antigravity's side pane or left sidebar (auto-detects Antigravity `hostContext.locale` with `EN` / `繁` / `简` header switch) to sign in with Google OAuth, view your signed-in account email & live rolling quota windows, accept Gemini Terms in one click, toggle native tool routing (**Image Generation**, **Music Generation (Lyria)**, **Video & GIF Generation (Veo)**, **Google Search**, **YouTube Summary**), and choose the **Worker Subagent** default model.
- **Automatic Capability Routing (`rules/AGENTS.md`)**: When a Tool Routing switch is **ON**, Antigravity routes that task to your Gemini App quota (`gemini_generate_image` instead of built-in `image-generator`, `gemini_generate_music` for native Lyria 3.5 music generation, `gemini_generate_video` for native Veo MP4/GIF video & image-to-video generation, `gemini_search` instead of `search_web`, `gemini_youtube` for YouTube URLs). Turn any switch **OFF** to hide/block that tool immediately and let Antigravity use its built-in tools. Ask Antigravity to use `gemini-app-worker` anytime for heavy reviews or long-context analysis.
- **Works in `agy` CLI Too**: In terminal surfaces without HTML panes, call `gemini_account` with `action: "login"` to get a clickable Google OAuth URL (and `gemini_quota` for plain-text quota output), with no shell commands required.

## Chat Privacy & Gemini History

> **Explicit models require Gemini History ON.** `gemini-neon`, `gemini-helium`, `gemini-carbon`, and opt-in `gemini_youtube` run as **normal Gemini conversations, not temporary chats**, so Google may store prompts, code and tool results in **Gemini History** on the signed-in Google account. `gemini-auto`, Search, Image, Music and Video use temporary chat.

- Prefer a **dedicated Google account** for Antigravity coding work instead of your primary personal account.
- The **Gemini App Bridge** panel shows this notice in **EN / 繁體中文 / 简体中文** and offers a read-only **Check history setting** button (`On` / `Off` / `Unknown`, throttled to once per 30 seconds, never on every request). If History is `Off`, the panel displays a warning because Google forces Auto model selection when History is off, causing explicit models and YouTube summary to fail until turned on at [Google Gemini Activity](https://myactivity.google.com/product/gemini). This plugin never modifies Google account settings.
- **Trust boundary:** the read-only history check action (`check_history`) is app-only (`_meta.ui.visibility: ["app"]`), which is enforced by the **MCP host**, not cryptographically by this server. Only use Antigravity (or another MCP Apps host) that honours app-only tool visibility, and do not point other MCP clients at this server expecting the model to be unable to call `gemini_account_ui_action`.
- Gemini **Memory** is a separate Google setting this plugin never changes; manage it inside Gemini itself.
- The notice is **UI-only**: it is never added to tool text, tool JSON or MCP `stdio`. On Antigravity surfaces without HTML panes (for example plain `agy` CLI), visit [Google Gemini Activity](https://myactivity.google.com/product/gemini) directly; `npx mcp-gemini-app login` also prints the privacy notice on **stderr** in the terminal (stdout stays machine-readable).
- When this plugin talks to a **Gateway** (`POST /mcp`) instead of Direct OAuth, Gemini History belongs to the Gateway's pool accounts and is never queried from this panel. Check account History status in the Gateway **Admin Panel → Accounts**.

## Check for updates

Use **Gemini App Bridge → Bridge runtime updates → Check npm**. This compares the running `mcp-gemini-app` server with npm and offers release notes and a copyable package name. It does **not** check or replace the Antigravity plugin, rules or skills. To follow npm releases with npx, use `mcp-gemini-app@latest` in the MCP config and restart the server when idle. Set `GEMINI_APP_CHECK_UPDATES=1` in the server environment for daily checks while the panel is open; the default is manual.

## Install

Requires **Node.js `>= 22`** and `mcp-gemini-app >= 0.1.17` (for the interactive MCP App panel and `--profile` support).

### Option 1 — Install directly from GitHub (recommended)

```bash
agy plugin install https://github.com/ShawTim/gemini-app2api/tree/main/extensions/antigravity
agy plugin list
```

### Option 2 — Install from a local clone

```bash
git clone https://github.com/ShawTim/gemini-app2api.git
agy plugin install ./gemini-app2api/extensions/antigravity
agy plugin list
```

*(Or inside an interactive `agy` session, run `/plugin install ./gemini-app2api/extensions/antigravity`.)*

### Option 3 — Manual directory install (global or workspace-scoped)

Copy `extensions/antigravity` into either plugin discovery directory:

- **Global (all workspaces)**: `~/.gemini/config/plugins/agy-gemini-app/`
- **Workspace-only**: `<your-workspace>/.agents/plugins/agy-gemini-app/`

```bash
cp -R ./gemini-app2api/extensions/antigravity ~/.gemini/config/plugins/agy-gemini-app
agy plugin list
```

### Local repo development (testing uncommitted `extensions/mcp/cli.js`)

To run directly against your local checkout instead of `npx -y mcp-gemini-app`, update `~/.gemini/config/plugins/agy-gemini-app/mcp_config.json`:

```json
{
  "mcpServers": {
    "mcp": {
      "command": "node",
      "args": ["/path/to/gemini-app2api/extensions/mcp/cli.js", "--profile", "antigravity"]
    }
  }
}
```

Validate your local plugin changes anytime with:

```bash
agy plugin validate --strict extensions/antigravity
```

## Sign In & Usage

After installing, open a new conversation (or reload Antigravity), open **Gemini App Bridge** from the sidebar / side pane (or ask Antigravity *"Sign in to Gemini App"*), and click **Sign in with Google**.

Manage the plugin anytime via CLI:

```bash
agy plugin list
agy plugin disable agy-gemini-app
agy plugin enable agy-gemini-app
agy plugin uninstall agy-gemini-app
```

Need multi-account pooling, automatic failover, or an Admin console? Run the self-hosted [gemini-app2api gateway](../../README.md) and connect its `POST /mcp` endpoint instead.
