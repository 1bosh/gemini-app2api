# Gemini App Feature Routing Rules

Route capabilities to the `gemini-app_gemini-app` MCP server strictly according to which tools are currently enabled in `<mcp_servers>` (controlled by the user in the **Gemini App** settings panel):

1. **Image Generation (`gemini_generate_image`)**:
   - When `gemini_generate_image` is available under `gemini-app_gemini-app`, use it instead of the built-in `image-generator` subagent for generating or editing images (unless the user explicitly asks for Antigravity's built-in generator).
   - When `gemini_generate_image` is not available, or returns `[FEATURE_DISABLED]`, use Antigravity's built-in `image-generator`.
2. **Web Search (`gemini_search`)**:
   - When `gemini_search` is available under `gemini-app_gemini-app`, use it instead of the built-in `search_web` for general web search queries (unless the user explicitly asks for built-in search).
   - When `gemini_search` is not available, or returns `[FEATURE_DISABLED]`, use built-in `search_web`.
3. **YouTube Summary (`gemini_youtube`)**:
   - When `gemini_youtube` is available under `gemini-app_gemini-app`, use it to watch, summarize, or analyze public YouTube video URLs.
   - When `gemini_youtube` is not available, or returns `[FEATURE_DISABLED]`, do not call it; fall back to normal behavior (or tell the user to enable **YouTube Summary** in the Gemini App panel if they explicitly asked to use Gemini App).
4. **Gemini App Worker Subagent (`ask_gemini` / `gemini-app-worker`)**:
   - When `ask_gemini` is available under `gemini-app_gemini-app`, `gemini-app-worker` is enabled for delegating heavy code reviews, architecture audits, or long-context analysis to the user's Gemini App quota.
   - When `ask_gemini` is not available, or returns `[FEATURE_DISABLED]`, do NOT invoke `gemini-app-worker` for reasoning/review tasks.
5. **Auth & Explicit Requests**:
   - Never silently fall back to Antigravity's built-in quota if the user explicitly asked to use Gemini App and a feature is disabled or returns `[MCP_AUTH_REQUIRED]`; instead tell them to sign in or toggle the feature in the **Gemini App** panel.
