<!-- search-meta
tags: [MCP, Python, React, FastAPI, SSE, streaming, Anthropic, Claude, Spotter, ThoughtSpot-MCP, full-stack]
apis: [ThoughtSpotMCPServer, AnthropicAPI, ClaudeAPI, FastAPI, SSE, MCPClient, VisualEmbedSDK, startAutoMCPFrameRenderer]
questions:
  - How do I build a chat UI that connects to ThoughtSpot via MCP?
  - How do I stream ThoughtSpot MCP responses to a React frontend using SSE?
  - How do I build a full-stack ThoughtSpot AI chat application with Python and React?
  - How do I use Server-Sent Events with ThoughtSpot MCP in a FastAPI Python server?
  - How do I use Claude with ThoughtSpot MCP server?
  - How do I use client-side MCP tool calling with custom headers?
  - How do I render ThoughtSpot MCP charts with startAutoMCPFrameRenderer?
  - How do I poll get_session_updates for a ThoughtSpot analytical session?
  - How do I pin the ThoughtSpot MCP api-version?
  - How do I integrate the ThoughtSpot MCP server into my own application?
  - How do I let users edit ThoughtSpot MCP charts in my app?
  - How do I save and reopen ThoughtSpot MCP charts in my chat history?
-->

# Python Agent with Simple React UI

A full-stack example that pairs a **Python (FastAPI) agent** with a **React chat UI**, running against the ThoughtSpot MCP server - with the **Spotter 3** agent, or **SpotterX** on clusters that have it (see [MCP endpoint and API version](#mcp-endpoint-and-api-version)). Two backends are included. Both build on the shared agent in `server/spotter_core.py` (tokens, MCP session, Claude tool loop, SSE), so copy that file along with whichever backend you take:

| Backend           | File                                                              | What it gives you                                             |
|-------------------|-------------------------------------------------------------------|---------------------------------------------------------------|
| **Agent**         | `server/claude_agent_with_spotter_mcp_server.py`                  | The agent, with history held in memory for the process life   |
| **Agent + history** | `server/claude_agent_with_spotter_mcp_server_and_chat_history.py` | The same, plus SQLite history you can list, reopen and delete |

Both use Anthropic Claude with a client-side MCP loop — the FastAPI process connects to the MCP server directly.

The backend streams responses to the frontend using Server-Sent Events (SSE), giving users a real-time chat experience while the agent queries ThoughtSpot for data insights and displays ThoughtSpot charts in an embed.

## Screenshot

![Python Agent with Simple React UI](Screenshot.png)

---

## Claude + the ThoughtSpot MCP Server

`spotter_core.py` (shared by both backends) runs Anthropic's Claude API with a **client-side agentic loop** — the FastAPI process connects directly to the [ThoughtSpot MCP server](https://github.com/thoughtspot/mcp-server) using custom HTTP headers (`Authorization` + `x-ts-host`). This is required because Anthropic's server-side MCP connector cannot send custom headers.

### Architecture

```
┌──────────────┐   SSE stream   ┌──────────────────────┐   MCP (streamable-http)           ┌─────────────┐
│  React Chat  │ ◄────────────► │  FastAPI + Claude    │ ◄──────────────────────────────►  │ ThoughtSpot │
│  (Vite)      │   /api/chat    │                      │   Authorization + x-ts-host       │ MCP Server  │
└──────────────┘                └──────────────────────┘                                   └─────────────┘
     :8000                              :8001                                             agent.thoughtspot.app
```

**Request flow:**

1. User sends a message from the React UI
2. FastAPI borrows the shared MCP session to `agent.thoughtspot.app` - opening it with auth headers and fetching the tool list only on the first message, or when the session has to be replaced (see [Shared MCP session](#shared-mcp-session))
3. Claude receives the user message + ThoughtSpot tool definitions
4. Claude calls ThoughtSpot tools; FastAPI executes each call over the MCP session
5. For `get_session_updates`, FastAPI polls the Analytics Agent to completion itself (see below)
6. Text deltas, agent progress, and rendered answers stream to the UI over SSE in real time

### Integrating the ThoughtSpot MCP server into your own application

This example is meant to be copied from. The steps below are the path from "ThoughtSpot cluster" to "charts in my app's chat", each pointing at the code to lift.

#### 1. Prepare ThoughtSpot and Anthropic

- **A trusted-authentication secret key**, so your backend can mint tokens: *Develop > Customizations > Security Settings > Trusted authentication*. (A username + password also works for a demo, but MFA-enabled instances reject it.)
- **Your app's origin allowlisted for embedding.** The charts render in a ThoughtSpot iframe, and the cluster's CSP `frame-ancestors` must include the origin your UI is served from - otherwise the browser blocks the embed. This example's dev server is pinned to `http://localhost:8000` for exactly that reason (`client/vite.config.js`). Add the origin to the CORS allowlist too: the SDK calls the cluster from the browser, for example to find a saved edit or regenerate an older chart. See the [security settings docs](https://developers.thoughtspot.com/docs/security-settings) for CSP and CORS allowlists.
- **An Anthropic API key** for the agent.

#### 2. Mint ThoughtSpot tokens on your server

The secret key never reaches the browser. The backend calls `POST /api/rest/2.0/auth/token/full` and uses the result two ways:

- `server_token()` - a cached token for the agent's own MCP and REST calls. A background task (`keep_server_token_fresh()`) mints it at startup and renews it about 12 minutes before it expires, so no request waits on a mint - which can take tens of seconds on a loaded cluster.
- `GET /api/ts-token` - a **fresh** token per call for the browser's Visual Embed SDK. The SDK requires a new token from every `getAuthToken` call; handing it the same one twice triggers its "Duplicate token" alert once that token stops verifying.

Copy `mint_token()`, `server_token()` and the `/api/ts-token` endpoint.

> **Production:** this example mints every token for one service user (`TS_EMBED_USERNAME`). In your app, mint for the **authenticated end user** instead, so ThoughtSpot's own permissions and row-level security apply to every question they ask.

#### 3. Connect to the MCP server from your backend

- Endpoint: `https://agent.thoughtspot.app/token/mcp?api-version=...`, with headers `Authorization: Bearer <token>` and `x-ts-host: <your cluster>`.
- Connect **client-side** (your process holds the MCP session), because Anthropic's server-side MCP connector cannot send the custom `x-ts-host` header.
- **Pin `api-version`** to a release date for anything you depend on - see [MCP endpoint and API version](#mcp-endpoint-and-api-version).
- **Share one session across requests.** Opening a session took 6-11 s on the clusters this was tested against. `connect_mcp()`, `McpPool` and `McpTurn` open it once, reconnect when it breaks or the token rotates, and retry a failed handshake once.

#### 4. Hand the tools to your LLM

- Convert `list_tools()` to your model's tool format (`build_tools()`), run the tool loop (`run_agent()`), and return all parallel tool results in one message.
- **Poll `get_session_updates` in your code, not in the model.** `send_session_message` returns immediately and the Analytics Agent answers asynchronously; `autopoll_session_updates()` polls to completion and gives the model one consolidated result.
- **Strip `iframe_url` from what the model sees** (`strip_rendered_answers()`) - your UI renders the chart, so the model only needs to summarize it.

#### 5. Stream progress and answers to your UI

Stream text, progress and answers as they arrive - an Analytics Agent answer typically takes tens of seconds. This example uses Server-Sent Events; the event contract is in [SSE events](#sse-events).

#### 6. Render the charts with the Visual Embed SDK

```ts
init({
  thoughtSpotHost: import.meta.env.VITE_TS_HOST,
  authType: AuthType.TrustedAuthTokenCookieless,
  getAuthToken: async () => {
    const response = await fetch("/api/ts-token", { cache: "no-store" });
    if (!response.ok) throw new Error(`Token request failed: ${response.status}`);
    return (await response.json()).token;
  },
  autoLogin: true, // fetch a replacement before the current token expires
});

// Upgrades every <iframe> whose src carries tsmcp=true into an authenticated embed.
// The renderer builds its own embeds: styling passed to init() does not reach them,
// so pass `customizations` here as well if you theme the embed.
startAutoMCPFrameRenderer({ frameParams: { height: "600px" } });
```

Then put an `<iframe src="{iframe_url}">` wherever an answer belongs - the renderer does the rest. Until the embed is ready, the renderer shows a loading placeholder in the frame; give the iframe your own `srcdoc` to style it (see [Chart rendering](#chart-rendering-with-startautomcpframerenderer)).

To let users change a chart and save the edit, add an element for the editor and pass it as `answerEditContainer` (see [Let users edit charts](#let-users-edit-charts)).

#### 7. (Optional) Persist chat history

Store the raw model messages, the `analytical_session_id`, and **each answer's `iframe_url` exactly as it arrived**. Render a stored `iframe_url` again as it is - even days later. An answer's session expires 8 hours after the answer is made, but its `iframe_url` also carries what the SDK needs to regenerate it, so an older chart is re-run against current data when it is shown. If the user edited the chart, the same URL shows their latest edit. See [How chat history works](#how-chat-history-works).

#### 8. Production checklist

- [ ] Tokens minted per end user, not for a shared service user.
- [ ] Authentication on your own endpoints (`/api/chat`, `/api/ts-token`, `/api/conversations`) - this example has none.
- [ ] Chat history scoped to the user who owns it.
- [ ] `api-version` pinned to a release date.
- [ ] Model output sanitized before rendering. This example renders markdown with `rehypeRaw`, which passes raw HTML through: add `rehype-sanitize` with a schema that allows only `<iframe>` tags pointing at your ThoughtSpot host.
- [ ] Iframe `src` validated: accept only `https:` URLs on your ThoughtSpot host before building an embed.
- [ ] Conversation history pruned or compacted - replaying an unbounded history grows every request.
- [ ] A real database if you run more than one server process.

### Prerequisites

- Python 3.10+ (required by `anthropic` 1.x)
- Node.js 18+
- Anthropic API key
- ThoughtSpot instance with a host URL, and either trusted-authentication credentials (username + secret key) or a static bearer token. The server refuses to start with neither.

### Environment Setup

From the project root (`python-react-agent-simple-ui/`):

```bash
cp env.template .env
```

Edit `.env` — the agent uses these variables:

```env
# Server-side — used by the Claude agent
ANTHROPIC_API_KEY=your_anthropic_api_key_here

# ThoughtSpot host (VITE_ prefix makes it available to the React client too)
VITE_TS_HOST=your-instance.thoughtspot.cloud

# Token minting - recommended. The server mints short-lived tokens for itself and
# for the browser; the secret never leaves the server.
TS_EMBED_USERNAME=the_thoughtspot_username_to_embed_as
TS_SECRET_KEY=your_trusted_auth_secret_key      # or TS_EMBED_PASSWORD=...
# TS_TOKEN_VALIDITY_SEC=1800                    # browser token lifetime
# TS_SERVER_TOKEN_VALIDITY_SEC=3600             # the server's own token lifetime

# Required only when no minting credentials are set - demo only
# VITE_TS_AUTH_TOKEN=your_thoughtspot_bearer_token

# Optional overrides
# ANTHROPIC_MODEL=claude-haiku-4-5
# TS_MCP_API_VERSION=2026-10-02
# TS_MCP_URL=https://agent.thoughtspot.app/token/mcp?api-version=2026-10-02
```

> **Note:** `VITE_TS_HOST` / `VITE_TS_AUTH_TOKEN` are read by both the Python server and the React client. You can also set them without the `VITE_` prefix as `TS_HOST` / `TS_AUTH_TOKEN` if you only need server-side access.

> **Warning:** With no minting credentials set, `/api/ts-token` serves the static `VITE_TS_AUTH_TOKEN`. That is for development only: the embed cannot recover once the token expires. For production, use [Trusted Authentication](https://developers.thoughtspot.com/docs/trusted-auth) and mint a token per end user.

### Running the agent

**Backend:**

```bash
cd server
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn claude_agent_with_spotter_mcp_server:app --reload --port 8001
```

**Frontend** (separate terminal):

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:8000`. The Vite dev server proxies `/api` to the FastAPI backend on port 8001. The frontend port is fixed (`strictPort`) because it is the origin allowlisted in the cluster's CSP `frame-ancestors`; serving the UI anywhere else makes the browser block the chart embeds.

Sanity check the MCP connection without the model:

```bash
curl -s http://localhost:8001/api/tools | python -m json.tool
```

### How it Works

#### MCP endpoint and API version

```
https://agent.thoughtspot.app/token/mcp?api-version=latest
```

The MCP server exposes several endpoint families and versions its toolset:

| Path | Auth | Toolset |
|------|------|---------|
| `/token/mcp` | Static bearer token + `x-ts-host` | Version-negotiated via `api-version` |
| `/bearer/mcp` | Static bearer token (legacy) | Frozen on the older, pre-Spotter 3 toolset (`getAnswer`, `getRelevantQuestions`, …) |
| `/mcp` | OAuth | Version-negotiated |

`api-version` accepts `latest`, `beta`, or a release date. This example defaults to `latest`, which always gets the newest toolset — convenient, but it means a ThoughtSpot release can change the tools and the update shape underneath you. **For anything you depend on, pin a release date** via `TS_MCP_API_VERSION`: a pinned date does not move, so your prompt and your tool-handling code stay in sync. Use `2026-10-02` or later: it is the first release with `get_data`, which the agent needs to read a chart's rows and edits.

**Spotter 3 and SpotterX.** On a cluster with SpotterX enabled, a `beta` `api-version` runs the analytical session tools on SpotterX; otherwise they run on Spotter 3. The tools, `create_analysis_session`'s result and the session updates look the same either way, so this example needs no changes to switch. SpotterX's `send_session_message` also takes an optional `dashboard_id`, and SpotterX can emit a `question` update when it needs the user to choose something; this UI does not render those itself, and Claude relays them as text.

**Raw session updates.** Appending `&enable-raw-session-updates=true` to `TS_MCP_URL` makes `get_session_updates` return the Analytics Agent's own updates instead of the server's digested ones. This example reads raw updates for **Spotter 3 only** (SpotterX's raw updates are a different event format), and builds each answer's `iframe_url` itself. Chart editing is not supported in this mode. See [Raw session updates](#raw-session-updates-spotter-3-only).

`list_orgs` / `switch_org` are OAuth-only — the server hides them on `/token/*`, so they never appear in the tool list for this static-token setup.

#### Server-side polling of `get_session_updates`

The ThoughtSpot Analytics Agent answers asynchronously: `send_session_message` returns immediately, and `get_session_updates` must be polled until `is_done: true`. Letting the *model* poll costs a full Claude round-trip per poll, and the first few polls usually return nothing at all.

Instead `autopoll_session_updates()` does it in-process: it polls with backoff until the Agent is done, accumulates every update, and hands Claude **one** consolidated tool result. Progress streams to the UI as `status` events while it waits - the Agent's steps ("Searching for Datasets", ...), not its reasoning prose, which arrives in word-sized chunks. The model still receives the full reasoning in the tool result.

The chat-history backend also keeps that reasoning for the UI. `emit_work_event()` sends each step, each stretch of reasoning prose, and each query the Agent tried before settling as a `work` event, and the client shows them in a collapsible **Show work** section above the answer. This is the Analytics Agent's own work as the MCP server reports it — it has nothing to do with Claude's extended thinking. Each group of tried queries is a **Visualized data** row, and each tried query carries its chart's `iframe_url`. The charts load only when the row is expanded, and a reopened chat renders them from their stored `iframe_url`, the same as its answers.

Tried queries stay out of the turn's `answers` list: only the settled answer is the reply's chart.

```python
POLL_INITIAL_DELAY = 0.75   # seconds before the first re-poll
POLL_MAX_DELAY = 4.0        # backoff cap; resets whenever new updates arrive
POLL_TIMEOUT = 300.0        # give up and tell the model what did arrive
```

#### Shared MCP session

Opening an MCP session costs several round trips (a discovery probe, `initialize`, `tools/list`) - 6-11 s on the clusters this was tested against. So one session is shared by every chat turn:

- `McpPool` holds it open in a background task. A turn borrows it through `McpTurn` and gives it back when the turn ends.
- It is replaced when the server token rotates (the old session stays open until the turns using it finish), or when it breaks.
- A tool call that finds the session dropped (`MCPError` -32600 with the message `"Session terminated"`) is repeated once on a fresh session - the server rejected it without running it, so repeating it is safe. The code checks the message as well as the code: the MCP client also raises -32600 in cases where the call may already have been processed. Any other connection error marks the session for replacement and is reported, without a retry.
- A session replaced mid-turn stays open until that turn ends, so a parallel tool call still running on it is not cut off.
- A failed handshake is retried once with a freshly minted token (`connect_mcp()`), because `initialize` intermittently returns a bare HTTP 500.

#### Answers are rendered by the client, not the model

Each `answer` update carries an `iframe_url` with a `tsmcp=true` marker. The server streams it to the browser as an `answer` SSE event; `App.tsx` mounts a bare `<iframe>` and the Visual Embed SDK's `startAutoMCPFrameRenderer` replaces it in place with a fully configured, authenticated ThoughtSpot embed.

Because the UI already draws the chart, the server **strips `iframe_url` out of the tool result Claude sees** and marks the update `rendered_in_ui: true`. That removes a long URL per answer from the context and stops the model from re-emitting markup for a chart that is already on screen.

#### Raw session updates (Spotter 3 only)

Raw updates carry no `iframe_url`, only the ids it is made of. `build_answer_iframe_url()` builds one in the same format the MCP server uses for digested updates, so the rest of the app - storage included - treats both alike:

```
https://<your-thoughtspot>/?tsmcp=true&tsmcpConvId=<analytical_session_id>&tsmcpMessageId=<update id>&tsmcpCreatedAt=<epoch ms>
  #/embed/conv-assist-answer?tsmcp=true&tsmcpConvId=<analytical_session_id>&tsmcpMessageId=<update id>&tsmcpCreatedAt=<epoch ms>
  &sessionId=<metadata.session_id>&genNo=<metadata.gen_no>&acSessionId=<metadata.transaction_id>&acGenNo=<metadata.generation_number>
```

- Put the `tsmcp*` parameters **after the hash as well**. ThoughtSpot reads them there; the ones before the hash are copies for older releases, and `tsmcp=true` there also marks the iframe for the SDK.
- `tsmcpConvId` is the session the update was polled from, `tsmcpMessageId` the raw update's `id`, and `tsmcpCreatedAt` the time the update arrived, in milliseconds since the Unix epoch (UTC).
- Build the URL **once, when the update arrives**, and store it. Rebuilding it later would stamp an old answer with a new creation time, and the SDK would render its expired session instead of regenerating it.

If you consume raw updates in your own app, build the URL the same way.

#### Conversation and session continuity

```
conversations:        { conv_id → [user msg, assistant msg + tool calls, tool results, ...] }
analytical_sessions:  { conv_id → analytical_session_id }
```

Full message history (tool interactions included) is kept in memory per `conv_id`. Each `/api/chat` request either starts a new conversation or continues one via the `response_id` returned in the previous `done` event. When Claude calls `create_analysis_session`, the returned `analytical_session_id` is stored and injected into the system prompt on later turns so follow-ups stay in the same ThoughtSpot session. A later successful `create_analysis_session` replaces it, so follow-ups go to the newest session. In practice the model opens a new session when the old one stops accepting messages (for example, after an Org switch); nothing in the code forces that.

#### Agentic loop

`run_agent()` runs until `stop_reason != "tool_use"`:

1. Stream from `claude_client.beta.messages.stream(...)` with the MCP tool definitions
2. Emit `delta` (text) and `status` (thinking / tool start) SSE events
3. On `tool_use`: execute every tool call **concurrently** with `asyncio.gather`, auto-polling `get_session_updates`
4. Append the assistant turn + **all** `tool_result` blocks in a single user message
5. Repeat

Other Claude API details worth noting:

- **Model:** `claude-haiku-4-5` by default. The agent only orchestrates ThoughtSpot's tools - the Analytics Agent does the analysis - so the fastest model fits. Measured on one question, the four model calls in a turn took ~4 s in total on Haiku 4.5, ~8 s on Opus 5 and ~17 s on Sonnet 5 (single runs; the Analytics Agent's own 40-100 s dominates either way). Haiku 4.5 runs without thinking, since it has no adaptive thinking; Sonnet 5 and Opus 5 use adaptive thinking (`{"type": "adaptive", "display": "summarized"}`).
- **Prompt caching:** `cache_control` on the last tool definition and on the system prompt. Tools and system prompt are byte-identical on every turn, so they sit at the front of the cacheable prefix. On Haiku 4.5 the cache does not engage: the prefix (~3.6K tokens) is under its 4,096-token minimum. Sonnet 5 and Opus 5 cache it.
- **Refusal fallbacks:** on `claude-opus-5` and `claude-fable-5-1` (`FALLBACK_CAPABLE_MODELS`), the `server-side-fallback-2026-07-01` beta with `fallbacks="default"` re-routes a declined request to a fallback model. Sonnet 5 and Haiku 4.5 have no fallback targets, so the beta is not sent for them. `stop_reason == "refusal"` is handled explicitly on every model.
- **Parallel tool results** go back in one user message — splitting them teaches the model to stop making parallel calls.

#### SSE events

| Event | Fields | Meaning |
|-------|--------|---------|
| `delta` | `text` | Streamed assistant text |
| `status` | `message` | Thinking, tool start, Analytics Agent step, or reconnecting |
| `answer` | `answer_id`, `title`, `query`, `iframe_url` | A chart to render |
| `work` | `kind`, `text`, `query`, `iframe_url` | One step of the Analytics Agent's work, for **Show work** (chat-history backend only). `kind` is `step` (progress), `thought` (reasoning prose — consecutive ones join into one), or `query` (a query tried before the final answer, with its chart's `iframe_url`) |
| `done` | `response_id` | Turn complete; pass `response_id` back for follow-ups |
| `error` | `message` | Fatal error for this turn |

### Customization

#### Change the Claude model

Set `ANTHROPIC_MODEL` in `.env`, or edit the constant in `server/spotter_core.py`:

```python
MODEL = os.getenv("ANTHROPIC_MODEL", "claude-haiku-4-5")
```

`model_request_options()` picks the thinking and fallback options each model accepts, so switching between `claude-haiku-4-5`, `claude-sonnet-5` and `claude-opus-5` needs no other change. Choose Sonnet 5 if follow-up questions need stronger reasoning than Haiku gives.

#### System prompt

Edit `SYSTEM_PROMPT` in `server/spotter_core.py` to change tone, focus, or datasource:

```python
# Uncomment to force one datasource for every question in this app:
# SYSTEM_PROMPT += "\nUse this datasource for all data questions: cd252e5c-b552-49a8-821d-3eadaa049cca."
```

#### Restrict available tools

`ALLOWED_TOOLS = None` (the default) passes through whatever the server exposes, which is usually right — the tool list is version-negotiated, so a hardcoded list silently drops tools added in later API versions. Set it, in `server/spotter_core.py`, to a list of names to restrict the agent:

```python
ALLOWED_TOOLS = ["create_analysis_session", "send_session_message", "get_session_updates"]
```

#### Available ThoughtSpot MCP tools

| Tool | Inputs | Outputs | Description |
|------|--------|---------|-------------|
| `check_connectivity` | — | `success` | Test connectivity and authentication. Call this if other tools are failing. |
| `search_objects` | `query`, optional `types`, `owner`, `tag`, `modified_since`, `verified_only`, `limit`, `cursor` | `results`, `next_cursor`, `status` | Find existing Liveboards, Answers, Liveboard vizzes and Worksheets by name. Returns identifiers and metadata only — never data, and it runs no queries. |
| `create_analysis_session` | `data_source_id` _(optional)_ | `analytical_session_id` | Start an analytical session. Omit `data_source_id` to let the Analytics Agent pick a source. Sessions are conversational — reuse one for follow-ups. |
| `send_session_message` | `analytical_session_id`, `message`, `additional_context` _(optional)_, `dashboard_id` _(optional, SpotterX only)_ | `success` | Ask a natural-language question. The answer is not returned here — it arrives via `get_session_updates`. Use `additional_context` for background the Agent could not know (e.g. "fiscal year starts in April"). |
| `get_session_updates` | `analytical_session_id` | `session_updates` (list), `is_done` | Incremental updates from the session. **This server polls it to completion for you** and returns one consolidated result. |
| `get_data` | `object_id`, `object_type`, optional `visualization_ids`, `max_rows` | `data` | Read the rows of a saved Answer or Liveboard, or of a chart from this chat (`object_id`: its `answer_id`, `object_type`: `ANALYTICS_AGENT_ANSWER`). Includes the user's saved edits. Returns 25 rows unless you set `max_rows`. Needs `api-version` `2026-10-02` or later and the privilege to download data. |
| `create_dashboard` | `title`, `answers` (list of `{answer_id, title}`), `note_tile` | `link` | Create a dashboard from answers. `note_tile` is raw single-line HTML. Returns a URL. |
| `list_orgs` / `switch_org` | — / `org_id` | `orgs` / `success`, `active_org_id` | OAuth-only; not exposed on the `/token/*` endpoint this example uses. |

**`session_update` fields** (items in `session_updates`):

| Field | Present when | Description |
|-------|--------------|-------------|
| `type` | always | `text`, `text_chunk`, `answer`, `step_notification`, or (SpotterX) `question` |
| `is_thinking` | always | Whether this update is part of the Agent's reasoning rather than its final answer. The server shows reasoning *steps* in the UI as status text and passes the reasoning prose to the model. The chat-history backend also keeps both for the **Show work** section. |
| `text` | `text`, `text_chunk`, `step_notification`, `question` | Message text. Consecutive `text_chunk` values are concatenated by the server before the model sees them. |
| `answer_id` | `answer` | Identifier to pass to `create_dashboard`. |
| `answer_title` | `answer` | Human-readable title. |
| `answer_data_source_id` | `answer` | Data source the answer was built on. |
| `answer_query` | `answer` | The search query the Agent used. |
| `iframe_url` | `answer` | Embeddable URL. Streamed to the browser, stored with chat history and rendered as it is; **stripped from the model's tool result** since the UI renders it. |

---

## Adding Chat History

### How chat history works

This is the big picture, with no code. The developer detail follows.

**The goal.** A user closes the app, comes back tomorrow, opens yesterday's chat and sees the same questions, replies and charts. They can also ask a follow-up question.

**What to save**

| Save this | Why |
|-----------|-----|
| Every question and reply, in order | To show the chat again, and so the AI keeps the context for follow-ups. |
| Each chart's `iframe_url`, exactly as it arrived | To show the chart again. Render it as it is; do not change or rebuild it. |
| The chat's current ThoughtSpot session (`analytical_session_id`) | So a follow-up question continues in the same session. |

#### Charts older than 8 hours

A chart's ThoughtSpot session expires 8 hours after the chart is made. The MCP server adds three query parameters to every `iframe_url` so the Visual Embed SDK can bring an older chart back on its own:

| Parameter | Meaning |
|-----------|---------|
| `tsmcpConvId` | The conversation (analytical session) that produced the chart. |
| `tsmcpMessageId` | The chart's message in that conversation (Spotter 3 only). |
| `tsmcpCreatedAt` | When the chart was made, in milliseconds since the Unix epoch (UTC). |

When `startAutoMCPFrameRenderer` meets a stored `iframe_url`:

- **Under 7 hours old:** it renders the chart from the session in the URL, as it did when the chart first streamed.
- **Edited by the user:** it renders the latest edit. You do not need to update the stored URL. An edited chart can run again on current data sooner than 7 hours. In a shared chat, others may see the original chart, or an error after 7 hours.
- **7 hours or older:** it regenerates the chart first. The chart's query is re-run against current data, so this takes a few seconds or more, and the frame shows its loading placeholder meanwhile. The regenerated chart carries a tooltip saying the data may have changed since the chat (set `staleAnswerNoticeText` or `suppressStaleAnswerNotice` to change it).
- **Cannot be regenerated:** the frame is replaced with "This answer could not be loaded." (set `unresolvedAnswerNoticeText` to change it). That happens when ThoughtSpot no longer holds the conversation, when the viewer cannot access the chart's data any more, or when the chart belongs to an Org the viewer's token is not in.

This needs Visual Embed SDK 1.56.0 or later. Each `iframe_url` names its own conversation, so a chat that spans several sessions - for example after an Org switch - needs nothing extra.

### If you save replies as HTML

Some apps save each reply as one HTML string, with the chart `<iframe>` inside it. That works as it is: save the HTML with the `<iframe>` and its `iframe_url` unchanged, and show it again later.

- **Save the HTML from the AI's reply,** before the charts load. Do not copy it from the page afterwards: the SDK has replaced each iframe with its own embed by then.
- **Start the SDK first.** Run `init()` and `startAutoMCPFrameRenderer()` (see [step 6](#6-render-the-charts-with-the-visual-embed-sdk)) before you add the HTML to the page. The SDK only upgrades iframes added after it starts.
- **Optionally add a `srcdoc`** to the iframe to style the loading placeholder; the SDK keeps it.
- **Chart shows "not logged in"?** The iframe must keep `tsmcp=true` in its link, and the SDK must be running on the page. Otherwise the browser opens ThoughtSpot itself, with no login. Also check that your site is on ThoughtSpot's CORS and frame-ancestors allowlists. See [Troubleshooting](#troubleshooting).
- **Only links on your own ThoughtSpot address** should be turned back into charts. Treat anything else in saved HTML as untrusted.

**Customer impact:** a chart can be regenerated only while ThoughtSpot keeps its conversation. Once ThoughtSpot removes a conversation, its charts cannot be rebuilt, though the saved messages still show.

The rest of this section is the technical detail for developers.

`claude_agent_with_spotter_mcp_server_and_chat_history.py` is the same agent plus a persistent chat history, so conversations survive a restart and the UI can list, reopen and delete them. Run it instead of `claude_agent_with_spotter_mcp_server`:

```bash
uvicorn claude_agent_with_spotter_mcp_server_and_chat_history:app --reload --port 8001
```

The React client works against both backends — it probes `/api/conversations` on load and renders the history sidebar only if that endpoint exists.

### Why the app owns chat history

The ThoughtSpot MCP server has its own conversation storage (`ConversationStorageServerSQLite`), but that is internal plumbing for `get_session_updates` delivery — read/write bookmarks and a short TTL, not a client-facing history API. An `analytical_session_id` also expires after prolonged inactivity. So chat history belongs to your app.

### Storage

SQLite through the Python stdlib — no extra dependency. Path defaults to `server/chat_history.db`, overridable with `CHAT_HISTORY_DB`. Writes run in a worker thread (`asyncio.to_thread`) so they never block the event loop, and the DB is opened in WAL mode so reads work while a turn is being written.

Two tables, because the browser and the model need different things:

| Table | Column | Purpose |
|-------|--------|---------|
| `conversations` | `id`, `title`, `created_at`, `updated_at` | The sidebar list. `title` is the first line of the first user message. |
| | `analytical_session_id` | The ThoughtSpot session, so a reopened conversation continues in the same one. |
| | `claude_messages` | The **raw** Claude message list — `tool_use` / `tool_result` / `thinking` blocks included — replayed into the next request so follow-ups keep full context after a restart. |
| `turns` | `role`, `content`, `answers`, `work` | What the UI renders. `answers` holds each chart's `iframe_url` and title, exactly as they streamed. `work` holds the Analytics Agent's steps for **Show work**; a tried query keeps its chart's `iframe_url`. `db_init()` adds the `work` column to databases created before it existed. |

`turns` cascades on delete (`PRAGMA foreign_keys=ON`), so removing a conversation removes its transcript.

A database written by an earlier version of this example holds no chart URLs, so its charts do not come back. Delete `server/chat_history.db` to start fresh.

`jsonable()` serializes the Claude history with `model_dump(mode="json")` rather than by hand. That matters for thinking blocks: their `signature` must come back **unchanged** on replay, and a hand-rolled `{"type", "text"}` mapping would drop it.

### Reopening a chat

`GET /api/conversations/{id}` is a plain read of the stored turns: it makes no ThoughtSpot calls. The client renders each stored `iframe_url` as it is, and the SDK decides per chart whether to render it directly or regenerate it (see [Charts older than 8 hours](#charts-older-than-8-hours)).

### What gets written when

```
POST /api/chat  →  create conversation row (first turn only)
                →  insert user turn
                →  run the agent loop, recording every SSE event
   done / error →  insert assistant turn (text + each chart's iframe_url and title + work)
                →  save claude_messages + the chat's latest analytical_session_id
```

`StreamRecorder` fans each SSE event out to both the browser and the transcript, so a reopened conversation renders from exactly the events the live one received. The assistant turn is written on the error paths too — the user turn is already stored, and skipping it would leave a question with no visible answer.

In-memory `conversations` / `analytical_sessions` dicts stay as a hot cache in front of SQLite; a miss (after a restart, say) falls back to the stored state.

### Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/conversations` | List conversations, newest first. Returns `id`, `title`, timestamps, `turn_count`. |
| `GET` | `/api/conversations/{id}` | One conversation with its `turns` (each `role`, `content`, `answers` with `iframe_url` and `title`, and `work`). |
| `PATCH` | `/api/conversations/{id}` | Rename. Body: `{"title": "..."}`. |
| `DELETE` | `/api/conversations/{id}` | Delete the conversation and its turns. |
| `GET` | `/api/ts-token` | A freshly minted ThoughtSpot token for the Visual Embed SDK (both servers). |
| `GET` | `/api/tools` | Debug: the MCP tool list for the current token and API version (both servers). |

### Limits of this example

- **Charts last only as long as ThoughtSpot keeps the conversation.** Once ThoughtSpot removes a conversation, its charts cannot be regenerated, though the saved messages still show.
- **No auth and no per-user scoping.** Every conversation in the file is visible to every caller. Add a user id column and filter on the authenticated user before this goes anywhere real.
- **No pruning.** `claude_messages` grows with every turn. For long-lived chats, add [context editing or compaction](https://docs.anthropic.com) rather than replaying an unbounded history.
- **Single process.** SQLite in WAL mode is fine for one uvicorn worker; use a real database if you run several.

## Project Structure

```
python-react-agent-simple-ui/
├── .env                                                          # Shared env vars (create from env.template)
├── env.template                                                  # Environment variable template
├── server/
│   ├── spotter_core.py                                           # the agent: tokens, MCP session, Claude tool loop, SSE
│   ├── claude_agent_with_spotter_mcp_server.py                   # /api/chat with in-memory history
│   ├── claude_agent_with_spotter_mcp_server_and_chat_history.py  # /api/chat + SQLite history, /api/conversations*
│   ├── test_spotter_core.py                                      # checks the raw-update chart link against the MCP server's format
│   ├── chat_history.db                                           # created on first run (gitignored)
│   └── requirements.txt                                          # Python dependencies
├── client/
│   ├── package.json                                              # Node dependencies; `npm run typecheck`
│   ├── tsconfig.json                                             # TypeScript config (type-check only; Vite builds)
│   ├── vite.config.js                                            # Vite config with API proxy + envDir
│   ├── index.html                                                # HTML entry point, and the panel the chart editor opens in
│   └── src/
│       ├── main.tsx                                              # React entry point
│       ├── App.tsx                                               # Chat UI component
│       ├── App.css                                               # Styles
│       └── vite-env.d.ts                                         # Types for import.meta.env
└── README.md
```

---

## Frontend (`client/src/App.tsx`)

The React client is shared across both backends:

- Reads the SSE stream with `fetch` + the `ReadableStream` API
- Renders assistant text as **markdown** (tables, code blocks, and raw HTML via `rehypeRaw`)
- Renders ThoughtSpot charts from `answer` events as auto-upgraded embeds
- Lets users **edit a chart** in a full-page panel and save the edit (see [Let users edit charts](#let-users-edit-charts))
- Shows **real-time status** — Claude thinking, tool calls, and Analytics Agent progress
- Shows a collapsible **Show work** section with the Analytics Agent's steps, reasoning and tried queries, when the backend sends `work` events
- Tracks `response_id` across turns for multi-turn continuity
- Has a **light / dark toggle** in the header. The choice is remembered in `localStorage`; until you pick one the app follows the system theme. The app palette is CSS variables in `App.css`, and the charts follow through `--ts-var-*` variables (see [Visual embed customization](#visual-embed-customization)). Toggling re-creates the charts on screen.
- Shows a **chat history sidebar** when the backend exposes `/api/conversations` — click to reopen a chat (charts and all), `×` to delete. A loading indicator shows while a stored chat is fetched. Against the backend without history the probe fails and the sidebar is simply not rendered.

### Chart rendering with `startAutoMCPFrameRenderer`

Every `iframe_url` the MCP server returns carries a `tsmcp=true` query parameter. `startAutoMCPFrameRenderer` puts a `MutationObserver` on `document.body`, finds any iframe with that marker, and replaces it in place with a fully configured ThoughtSpot embed — merging the SDK's embed params (auth, styling, host) with the ones already on the URL. The app passes each `iframe_url` through unchanged, live or stored; the SDK regenerates an answer old enough to need it (see [Charts older than 8 hours](#charts-older-than-8-hours)).

```javascript
import { startAutoMCPFrameRenderer } from "@thoughtspot/visual-embed-sdk";

// After init(). Returns the observer — call observer.disconnect() to stop watching.
startAutoMCPFrameRenderer({
  frameParams: { height: "600px" },
});
```

This works for both paths into the DOM: charts the server streams as `answer` events, and any `<iframe>` the model writes into its markdown.

The client injects each answer's iframe as markup rather than rendering `<iframe>` as JSX. The renderer swaps the element with `replaceWith()`, so React must not own that node - React owns only the wrapper:

```tsx
function AnswerFrame({ html }: { html: string }) {
  // Created once per mount: a fresh { __html } object on every render makes React
  // rewrite the markup, which throws away the embed and renders the answer again.
  const [markup] = useState(() => ({ __html: html }));
  return <div dangerouslySetInnerHTML={markup} />;
}

<AnswerFrame key={html} html={html} />  // html = answerHtml(answer, theme)
```

Keep that prop object stable. An inline `dangerouslySetInnerHTML={{ __html: ... }}` is re-applied on every re-render of the message list - every keystroke and every streamed delta - and each time the renderer renders the chart from scratch. For an answer it has to regenerate, that re-runs the query and takes tens of seconds.

The placeholder iframe also carries a `srcdoc` ("Loading chart…") styled for the app's theme. `srcdoc` takes precedence over `src`, so the browser never loads the placeholder's ThoughtSpot URL itself - the renderer only reads it. The SDK adds a plain placeholder to a frame that has no `srcdoc` and keeps one the app sets; without either, the frame would load ThoughtSpot unauthenticated and show its login page or an error until the swap. For an answer being regenerated that window is the time its query takes to re-run - 25 s or more on a loaded cluster.

### Let users edit charts

Users can change a chart without leaving your app. For example, a sales manager asks for sales by region and gets five regions. They click **Edit**, filter out West and click **Done**. The chart now shows four regions, and it still does when they open the chat again.

**What you need**

- ThoughtSpot Cloud 26.12.0.cl or later, with answer editing turned on. Ask your ThoughtSpot contact to turn it on for you.
- Visual Embed SDK 1.56.0 or later.
- **Cookieless sign-in** (`AuthType.TrustedAuthTokenCookieless`). Other sign-in types are not supported for chart editing.
- The **Can use Spotter** privilege for every user who will edit.
- MCP `api-version` `2026-10-02` or later, or `latest`. Do not add `enable-raw-session-updates=true`: chart editing is not supported in that mode.
- **The same ThoughtSpot user in the browser and on the MCP server.** Only the user who asked the question can see its edits. This example uses `TS_EMBED_USERNAME` for both. If you sign in each user separately, use that user's token for both.
- The privilege to download data, for users whose agent should see their edits. The agent needs it to call `get_data`.

**1. Add an empty element for the editor.** In this example it is `#answer-editor-panel` in `client/index.html`, styled in `App.css`. It is outside the React root, so a re-render never touches the editor. Give `#answer-editor` a height, because the editor fills it.

```html
<div id="answer-editor-panel" hidden>
  <button type="button" id="answer-editor-close" aria-label="Close the editor">&times;</button>
  <div id="answer-editor"></div>
</div>
```

**2. Give it to the renderer.** The SDK opens the editor in the element, takes it out when the user is done, and updates the chart after a save. Your app only shows and hides the panel.

```js
import { init, startAutoMCPFrameRenderer, AuthType, Action } from "@thoughtspot/visual-embed-sdk";

init({
  thoughtSpotHost: "https://your-company.thoughtspot.cloud",
  authType: AuthType.TrustedAuthTokenCookieless,
  // Your server must return a new token on every call
  getAuthToken: async () => {
    const response = await fetch("/api/ts-token");
    return (await response.json()).token;
  },
});

const panel = document.getElementById("answer-editor-panel");
const editor = document.getElementById("answer-editor");

startAutoMCPFrameRenderer({
  frameParams: { height: "600px" },
  // hiddenActions: [Action.Edit], // editing off
  answerEditContainer: editor,
  onEditStart: () => { panel.hidden = false; },
  onEditEnd: ({ status, error }) => {
    panel.hidden = true;
    if (status === "failed") console.error(error);
  },
});
```

**3. Let the user close it.** The editor has its own **Done** and **Discard**. A close button also helps when the editor shows an error or a sign-in page. Removing the editor from the element cancels the edit:

```js
document.getElementById("answer-editor-close").addEventListener("click", () => {
  editor.replaceChildren();
  panel.hidden = true;
});
```

`onEditEnd` gets one of these statuses:

| Status | Meaning |
|--------|---------|
| `saved` | The user clicked Done and the edit was saved. |
| `unchanged` | The user clicked Done without changing anything. |
| `discarded` | The user clicked Discard, or left with your close button. The close button does not trigger `onEditEnd` right away: it runs on the next Edit click. |
| `failed` | The editor could not open. The reason is in `error`. |

Good to know:

- **Edit inside the chart's own frame.** Leave out `answerEditContainer`. The editor needs room, so this suits large frames. `onEditEnd` then runs only after a save, and `onEditStart` does not run.
- **Turn editing off.** Pass `hiddenActions: [Action.Edit]`.
- **Only the person who asked sees an edit.** In a shared chat, others may see the original chart, or an error after 7 hours.
- **Charts can run again on current data.** This happens to every chart opened more than 7 hours after it was made. An edited chart can run again sooner. Its numbers can change.
- **The agent is not told about an edit.** When it calls `get_data` again with the same `answer_id`, it gets the edited rows. Left alone, it often answers from the old numbers instead. So when `onEditEnd` reports `saved`, this example sends `charts_edited: true` with the user's next message, and the server makes the agent call `get_data` before it replies (`first_tool_choice()` in `server/spotter_core.py`). A tool cannot be forced on a model that is thinking (Sonnet 5, Opus 5), so those get only a note (`CHART_EDITED_NOTE`), which a model can ignore. Reloading the page before that message loses the flag.
- **Look the element up before any chat renders**, as `App.tsx` does. Chat messages can contain HTML, so a later lookup by id could match something inside a message.

### Visual embed customization

ThoughtSpot embed styling is configured at the top of `client/src/App.tsx`. The same `customizations` must go to both `init()` and `startAutoMCPFrameRenderer()` - the renderer builds its own embeds, so styling passed only to `init()` does not reach the charts. `App.tsx` themes the charts through the renderer's view config (`embedViewConfig`) rather than `init()`: that way the header's light/dark toggle can change the theme (dark `--ts-var-*` variables for dark, none for light) and re-create the charts already on screen. The SDK copies the view config once, when the renderer starts, but keeps the same `customizations` object. So change `style` inside that object, as `setEmbedTheme()` does. If you replace `customizations` with a new object, new charts keep the old theme. `getAuthToken` fetches a fresh token from `/api/ts-token` on every call (see [step 2](#2-mint-thoughtspot-tokens-on-your-server)):

```ts
init({
  thoughtSpotHost: import.meta.env.VITE_TS_HOST,
  authType: AuthType.TrustedAuthTokenCookieless,
  getAuthToken: async () => {
    const response = await fetch("/api/ts-token", { cache: "no-store" });
    if (!response.ok) throw new Error(`Token request failed: ${response.status}`);
    return (await response.json()).token;
  },
  autoLogin: true,
  customizations: {
    style: {
      customCSS: {
        variables: {
          "--ts-var-button-border-radius": "10px",
          "--ts-var-button--secondary-background": "#FDE9AF",
          "--ts-var-button--secondary--hover-background": "#FCD977",
          "--ts-var-menu-background": "#FDE9AF",
          // Full list of variables: https://developers.thoughtspot.com/docs/custom-css
        },
      },
    },
  },
});
```

---

## Troubleshooting

| Issue                                     | Fix                                                                    |
|-------------------------------------------|------------------------------------------------------------------------|
| `ANTHROPIC_API_KEY` errors                | Ensure `.env` in the project root contains a valid Anthropic API key   |
| ThoughtSpot auth errors                   | Verify `VITE_TS_HOST`, and `TS_EMBED_USERNAME` + `TS_SECRET_KEY` (or `VITE_TS_AUTH_TOKEN` when not minting). The server log prints the cluster's reason, e.g. `Service Secret code is not valid` |
| "Duplicate token" alert in the embed      | The browser is getting the same token twice - set the minting variables so `/api/ts-token` mints a fresh one per call |
| MCP connection failures                   | `curl localhost:8001/api/tools` — if that fails, the token or `VITE_TS_HOST` is wrong |
| `MCPError: Server returned an error response` | The MCP server's `initialize` returned HTTP 500. It is retried once automatically; if it persists, the MCP service or cluster is having trouble |
| Tool calls fail with `Failed to validate connection` | The cluster no longer accepts the token. The server renews its token before expiry; restart it if the error persists |
| An old chart shows "This answer could not be loaded." (new charts are fine) | The SDK could not regenerate it: ThoughtSpot no longer holds that conversation, the viewer cannot access the chart's data any more, or the chart is in an Org the viewer's token is not in. The saved messages still show. If every old chart fails, check that your site is on the cluster's **CORS** allowlist - regenerating calls the cluster from the browser. |
| A reopened chat shows "This chart is no longer available" | The chart was saved by an earlier version of this example, which did not store its `iframe_url`. The messages still show. Ask the question again for a new chart. |
| Old charts are blank or show a login page | The stored `iframe_url` has no `tsmcpConvId` / `tsmcpCreatedAt` (saved from an older MCP server, or rebuilt by hand), or the SDK is older than 1.56.0. Store the `iframe_url` exactly as it arrived. |
| Chart shows "not logged in" or a login page | Work down this list: (1) **Your site is not allowed by ThoughtSpot.** In ThoughtSpot go to Develop > Customizations > Security Settings and add your site's address (for example `http://localhost:8000`) to both the **CORS** allowlist and the **CSP frame-ancestors** allowlist. A browser console error mentioning `/callosum/v1/session/isactive` and "CORS policy" confirms this. (2) **The SDK is not running, or started too late.** `init()` and `startAutoMCPFrameRenderer()` must run before the chart's iframe is added to the page; the SDK ignores iframes that were already there. (3) **The iframe link has no `tsmcp=true`.** Only links with it are upgraded to a logged-in chart; any other iframe loads ThoughtSpot directly and shows the login page. (4) **No token.** Open `/api/ts-token` in the browser; it must return a `token`. |
| Charts blocked / blank iframe             | The UI's origin is not in the cluster's CSP `frame-ancestors`. Serve the UI from the allowlisted origin (`http://localhost:8000` here) |
| Only legacy tools (`getAnswer`, …) appear | You are on a `/bearer/*` URL; use `/token/mcp?api-version=2026-10-02`  |
| `list_orgs` / `switch_org` missing        | Expected — they are OAuth-only and hidden on `/token/*`                |
| `ImportError: streamable_http_client`     | Old `mcp` package; `pip install -r requirements.txt` (needs `mcp>=2.1.1`) |
| Charts never appear                       | Check the browser console for the Visual Embed SDK, and that `npm install` picked up `@thoughtspot/visual-embed-sdk` 1.56.0 or later |
| No Edit button on a chart                 | Check the list in [Let users edit charts](#let-users-edit-charts). If you pass `visibleActions`, it must include `Action.Edit` |
| New charts keep the old theme after a theme change | Change `style` inside the `customizations` object instead of replacing the object (see [Visual embed customization](#visual-embed-customization)) |
| No charts with raw session updates        | Raw updates are read for Spotter 3 only. With a `beta` `api-version` on a SpotterX cluster, drop `enable-raw-session-updates` |
| Answers render twice                      | The model emitted its own `<iframe>` too — reinforce that rule in `SYSTEM_PROMPT` |
| History sidebar missing                   | You are running `claude_agent_with_spotter_mcp_server`; run `claude_agent_with_spotter_mcp_server_and_chat_history` for history |
| History empty after restart               | `CHAT_HISTORY_DB` points somewhere new, or the process cannot write to `server/` |
| CORS errors in browser                    | Ensure FastAPI server is running on port 8001                          |
| Blank responses                           | Check FastAPI logs for streaming or MCP errors                         |
| Follow-up questions lose context          | Ensure `response_id` is passed back in subsequent `/api/chat` requests |

---

## Learn More

- [Anthropic Claude API](https://docs.anthropic.com)
- [Model Context Protocol](https://modelcontextprotocol.io)
- [ThoughtSpot MCP Server](https://github.com/thoughtspot/mcp-server)
- [ThoughtSpot Visual Embed SDK](https://developers.thoughtspot.com/docs/visual-embed-sdk)
- [ThoughtSpot Developer Docs](https://developers.thoughtspot.com)
- [ThoughtSpot Trusted Auth](https://developers.thoughtspot.com/docs/trusted-auth)
