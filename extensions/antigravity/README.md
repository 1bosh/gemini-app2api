# Gemini App Plugin for Antigravity

Single-account, zero-server Antigravity plugin backed by [`mcp-gemini-app`](../mcp/README.md). Works in **Antigravity App (2.0)**, **Antigravity IDE**, and **`agy` CLI**.

> **Unofficial interoperability research tool.** Not affiliated with or endorsed by Google. Uses official Google OAuth loopback sign-in over native HTTP/2 (zero Chrome cookie or Keychain scraping). See [DISCLAIMER.md](../../DISCLAIMER.md).

## Features

- **Zero-CLI UI Sign-In (MCP App Panel)**: Open the **Gemini App** panel in Antigravity's side pane or left sidebar and click **Sign in with Google** (with live status polling, visual quota progress bars, headless/SSH redirect URL paste, and Sign Out).
- **Works in `agy` CLI Too**: In terminal surfaces without HTML panes, call `gemini_account` with `action: "login"` to get a clickable Google OAuth URL (and `gemini_quota` for plain-text quota output), with no shell commands required.
- **Separate Gemini App Quota**: Offload heavy code reviews, architecture second opinions, 512k long-context analysis, PNG/JPEG/WebP/GIF image inspection (`ask_gemini`), live Google Search (`gemini_search`), and native Nano Banana image generation/editing (`gemini_generate_image`) to your Gemini App subscription (`gemini-neon`, `gemini-carbon`, `gemini-hydrogen`, `gemini-flash-lite`, `gemini-auto`).
- **Bundled Subagent (`gemini-app-worker`)**: Delegate large reviews, research, or image generation to the included `gemini-app-worker` subagent so your main Antigravity conversation stays lean.

## Install

Requires **Node.js `>= 22`** and `mcp-gemini-app >= 0.1.17` (for the interactive MCP App panel).

```bash
agy plugin install https://github.com/ShawTim/gemini-app2api/tree/main/extensions/antigravity
```

Or for local repo development (testing uncommitted changes to `extensions/mcp/cli.js` directly instead of npm):

```json
{
  "mcpServers": {
    "gemini-app": {
      "command": "node",
      "args": ["/path/to/gemini-app2api/extensions/mcp/cli.js"]
    }
  }
}
```

Then open **Gemini App** from the Antigravity sidebar (or ask Antigravity *"Sign in to Gemini App"*) and click **Sign in with Google**.

Need multi-account pooling, automatic failover, or an Admin console? Run the self-hosted [gemini-app2api gateway](../../README.md) and connect its `POST /mcp` endpoint instead.
