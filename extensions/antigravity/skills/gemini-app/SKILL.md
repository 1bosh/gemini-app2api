---
name: gemini-app
description: Use your separate Google Gemini App subscription quota (Gemini 4 Neon, Carbon, Hydrogen, Google Search, image/GIF inspection, and Nano Banana image generation/editing) from Antigravity App or CLI via mcp-gemini-app with one-click UI OAuth sign-in, live quota panels, and a bundled worker subagent.
---

# Gemini App (Antigravity Plugin)

Use this skill when the user wants to:
- Sign in to Google Gemini App, check subscription tier, or inspect live rolling quota windows without running terminal commands.
- Offload heavy architecture analysis, second-opinion code reviews, long-document synthesis, multimodal image/GIF inspection, or live Google Search grounding to their separate **Gemini App** subscription quota (`mcp-gemini-app`).

## 1. Zero-CLI Account Sign-In & Live Quota Panel

- **Check status / open the Account & Quota UI**: Call `gemini_account` with `{}` (or `gemini_quota` when signed in).
  - In **Antigravity App / IDE**, this renders the interactive **Gemini App** MCP App panel (also accessible from the side pane `+` menu and left sidebar) with a one-click **Sign in with Google** button, live tier/model pills, visual quota bars, headless/SSH redirect URL paste, and **Sign Out**.
- **Explicit sign-in (works in both App and `agy` CLI)**: When the user asks to sign in, or when a tool returns `[MCP_AUTH_REQUIRED]`, call `gemini_account` with `{"action": "login"}` to start Google OAuth and immediately present the browser sign-in URL (no terminal commands needed; for headless/SSH without UI, tell the user to run `npx -y mcp-gemini-app login --remote`).
- **Never ask the user to export Chrome cookies or grant Keychain access**: `mcp-gemini-app` uses official Google OAuth + native HTTP/2 only, storing credentials locally in `~/.gemini-app2api-mcp/auth.json` (`0600`).

## 2. Routing Work to Gemini App Quota

| Task | Tool & Recommended Settings |
|---|---|
| Second-opinion code review, architecture audit, long-context analysis, multimodal PNG/JPEG/WebP/GIF inspection | `ask_gemini` (`model: "gemini-neon"` or `"gemini-carbon"` for eligible Pro/Ultra accounts; `"gemini-hydrogen"` for fast turns / Plus accounts; `"thinking_level": 2` for deep work) |
| Live public web search with verified citations | `gemini_search` (automatically routes through `gemini-hydrogen` at `thinking_level: 1`) |
| Native image generation & reference-image editing (Nano Banana) | `gemini_generate_image` (`prompt`, optional `aspect_ratio`, up to 4 reference `images`, optional `output_path`; runs with `temporaryChat: true` so no chat history is left behind) |
| Check subscription tier & rolling quota windows | `gemini_quota` or `gemini_account` |

### Subagent Offload Pattern (Save Primary Antigravity Quota)

This plugin bundles a dedicated **`gemini-app-worker`** subagent (`agents/gemini-app-worker.md`). For large code reviews, research tasks, or image generation, delegate to `gemini-app-worker` (with `Model: "flash"`) so the main conversation stays lean while heavy work runs on your Gemini App subscription quota.

## 3. Tier & Feature Boundaries

- **Subscription tiers**: Free accounts auto-route to `gemini-auto`; confirmed Google AI Plus accounts default omitted `model` to `gemini-hydrogen`; Pro / Ultra accounts unlock `gemini-neon` and eligible `gemini-carbon`.
- **Images**: Supports static PNG, JPEG, WebP, and native pass-through GIF (animated GIFs rely on upstream first-frame handling; up to 16 images per call, `20 MiB` each).
- **Unofficial interoperability tool**: Not affiliated with or endorsed by Google. For multi-account pooling and failover, use the self-hosted `gemini-app2api` gateway's `/mcp` endpoint instead.
