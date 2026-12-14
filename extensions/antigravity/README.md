# `agy-gemini-app` — Gemini App Bridge Plugin for Antigravity

Single-account, zero-server Antigravity plugin backed by [`mcp-gemini-app`](../mcp/README.md). Works in **Antigravity App (2.0)**, **Antigravity IDE**, and **`agy` CLI**.

> **Unofficial interoperability research tool.** Not affiliated with or endorsed by Google. Uses official Google OAuth loopback sign-in over native HTTP/2 (zero Chrome cookie or Keychain scraping). See [DISCLAIMER.md](../../DISCLAIMER.md).

## Features

- **Settings & Quota Panel (MCP App)**: Open **Gemini App** from Antigravity's side pane or left sidebar to sign in with Google OAuth, view your signed-in account email & live rolling quota windows, accept Gemini Terms in one click, toggle native tool routing (**Image Generation**, **Google Search**, **YouTube Summary**), and choose the **Worker Subagent** default model.
- **Automatic Capability Routing (`rules/AGENTS.md`)**: When a Tool Routing switch is **ON**, Antigravity routes that task to your Gemini App quota (`gemini_generate_image` instead of built-in `image-generator`, `gemini_search` instead of `search_web`, `gemini_youtube` for YouTube URLs). Turn any switch **OFF** to hide/block that tool immediately and let Antigravity use its built-in tools. Ask Antigravity to use `gemini-app-worker` anytime for heavy reviews or long-context analysis.
- **Works in `agy` CLI Too**: In terminal surfaces without HTML panes, call `gemini_account` with `action: "login"` to get a clickable Google OAuth URL (and `gemini_quota` for plain-text quota output), with no shell commands required.

## Install

Requires **Node.js `>= 22`** and `mcp-gemini-app >= 0.1.17` (for the interactive MCP App panel).

```bash
agy plugin install https://github.com/ShawTim/gemini-app2api/tree/main/extensions/antigravity
```

Or for local repo development (testing uncommitted changes to `extensions/mcp/cli.js` directly instead of npm):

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

Then open **Gemini App** from the Antigravity sidebar (or ask Antigravity *"Sign in to Gemini App"*) and click **Sign in with Google**.

Need multi-account pooling, automatic failover, or an Admin console? Run the self-hosted [gemini-app2api gateway](../../README.md) and connect its `POST /mcp` endpoint instead.
