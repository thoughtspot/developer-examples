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
-->

# Python Agent with Simple React UI

A full-stack example that pairs a **Python (FastAPI) agent** with a **React chat UI**, running against the ThoughtSpot MCP server's **Spotter 3** toolset. Two backends are included. Both build on the shared agent in `server/spotter3_core.py` (tokens, MCP session, Claude tool loop, SSE), so copy that file along with whichever backend you take:

| Backend                 | File                                                               | What it gives you                                          |
|-------------------------|--------------------------------------------------------------------|------------------------------------------------------------|
| **Spotter 3**           | `server/claude_agent_with_spotter3_mcp_server.py`                  | The agent, with history held in memory for the process life |
| **Spotter 3 + history** | `server/claude_agent_with_spotter3_mcp_server_and_chat_history.py` | The same, plus SQLite history you can list, reopen and delete |

Both use Anthropic Claude with a client-side MCP loop — the FastAPI process connects to the MCP server directly.

The backend streams responses to the frontend using Server-Sent Events (SSE), giving users a real-time chat experience while the agent queries ThoughtSpot for data insights and displays ThoughtSpot charts in an embed.

## Screenshot

![Python Agent with Simple React UI](Screenshot.png)

---

## Claude + the Spotter 3 MCP Server

`spotter3_core.py` (shared by both backends) runs Anthropic's Claude API with a **client-side agentic loop** — the FastAPI process connects directly to the [ThoughtSpot MCP server](https://github.com/thoughtspot/mcp-server) using custom HTTP headers (`Authorization` + `x-ts-host`). This is required because Anthropic's server-side MCP connector cannot send custom headers.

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
- **Your app's origin allowlisted for embedding.** The charts render in a ThoughtSpot iframe, and the cluster's CSP `frame-ancestors` must include the origin your UI is served from - otherwise the browser blocks the embed. This example's dev server is pinned to `http://localhost:8000` for exactly that reason (`client/vite.config.js`). Add the origin to the CORS allowlist too: the SDK calls the cluster from the browser, for example to find a saved edit. See the [security settings docs](https://developers.thoughtspot.com/docs/security-settings) for both allowlists.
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

> **New SDK:** in this README, "the new SDK" means the first Visual Embed SDK release that has `answerEditContainer`. Versions up to 1.55.2 do not have it.

Then put an `<iframe src="{iframe_url}" srcdoc="Loading chart…">` wherever an answer belongs - the renderer does the rest. The `srcdoc` is what the frame shows until the swap; without one, the new SDK shows its own loading placeholder (see [Chart rendering](#chart-rendering-with-startautomcpframerenderer)).

To let users change a chart and save the edit, add an element for the editor and pass it as `answerEditContainer` (see [Let users edit charts](#let-users-edit-charts)).

#### 7. (Optional) Persist chat history

Store the raw model messages, the `analytical_session_id`, and **one placeholder per answer holding only the session that produced it**. On replay, the SDK resolves a current chart from the answer's session id and its index in that session. With the new SDK, your app can save each `iframe_url` instead, which is simpler (see [Saving the chart link instead](#saving-the-chart-link-instead)). For the big picture, start with [How chat history works](#how-chat-history-works).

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
# TS_MCP_API_VERSION=2026-05-01
# TS_MCP_URL=https://agent.thoughtspot.app/token/mcp?api-version=2026-05-01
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
uvicorn claude_agent_with_spotter3_mcp_server:app --reload --port 8001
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

`api-version` accepts `latest`, `beta`, or a release date. This example defaults to `latest`, which always gets the newest toolset — convenient, but it means a ThoughtSpot release can change the tools and the update shape underneath you. **For anything you depend on, pin a release date** via `TS_MCP_API_VERSION`: a pinned date does not move, so your prompt and your tool-handling code stay in sync. `2026-05-01` is the first release of the Spotter 3 (analytical session) toolset.

`list_orgs` / `switch_org` are OAuth-only — the server hides them on `/token/*`, so they never appear in the tool list for this static-token setup.

#### Server-side polling of `get_session_updates`

The ThoughtSpot Analytics Agent answers asynchronously: `send_session_message` returns immediately, and `get_session_updates` must be polled until `is_done: true`. Letting the *model* poll costs a full Claude round-trip per poll, and the first few polls usually return nothing at all.

Instead `autopoll_session_updates()` does it in-process: it polls with backoff until the Agent is done, accumulates every update, and hands Claude **one** consolidated tool result. Progress streams to the UI as `status` events while it waits - the Agent's steps ("Searching for Datasets", ...), not its reasoning prose, which arrives in word-sized chunks. The model still receives the full reasoning in the tool result.

The chat-history backend also keeps that reasoning for the UI. `emit_work_event()` sends each step, each stretch of reasoning prose, and each query the Agent tried before settling as a `work` event, and the client shows them in a collapsible **Show work** section above the answer. This is the Analytics Agent's own work as the Spotter MCP server reports it — it has nothing to do with Claude's extended thinking. Each group of tried queries is a **Visualized data** row. Its charts load only when the row is expanded:

- **Live:** the `work` event carries the thinking answer's own `iframe_url` / `frame_params`, so the chart renders immediately.
- **Replayed:** those URLs expire with the answer (about 8 hours), so they are never stored. `GET /api/conversations/{id}` returns each turn's `work_answer_ids` — ThoughtSpot's ids for its thinking answers, in step order. Expanding a row calls `GET /api/conversations/{id}/work-answers/{answer_id}`, which loads that answer again through the conversation service and returns fresh embed ids. Loading re-runs the query, so it can take 30s+ on a busy cluster; the client starts each load once and reuses it.

Thinking answers stay out of the turn's `answers` list: stored answers are resolved by their position among the *non-thinking* answers (by the SDK too), so counting a thinking answer there would shift every later chart onto the wrong one.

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
| `answer` | `answer_id`, `analytical_session_id`, `title`, `query`, `iframe_url`, `frame_params` | A chart to render. `frame_params` carries the embed ids when there is no ready-made `iframe_url` |
| `work` | `kind`, `text`, `query`, `iframe_url`, `frame_params` | One step of the Analytics Agent's work, for **Show work** (chat-history backend only). `kind` is `step` (progress), `thought` (reasoning prose — consecutive ones join into one), or `query` (a query tried before the final answer) |
| `session_message` | `analytical_session_id` | ThoughtSpot accepted a question in this session. Used to save chat history; the UI ignores it. |
| `done` | `response_id` | Turn complete; pass `response_id` back for follow-ups |
| `error` | `message` | Fatal error for this turn |

### Customization

#### Change the Claude model

Set `ANTHROPIC_MODEL` in `.env`, or edit the constant in `server/spotter3_core.py`:

```python
MODEL = os.getenv("ANTHROPIC_MODEL", "claude-haiku-4-5")
```

`model_request_options()` picks the thinking and fallback options each model accepts, so switching between `claude-haiku-4-5`, `claude-sonnet-5` and `claude-opus-5` needs no other change. Choose Sonnet 5 if follow-up questions need stronger reasoning than Haiku gives.

#### System prompt

Edit `SYSTEM_PROMPT` in `server/spotter3_core.py` to change tone, focus, or datasource:

```python
# Uncomment to force one datasource for every question in this app:
# SYSTEM_PROMPT += "\nUse this datasource for all data questions: cd252e5c-b552-49a8-821d-3eadaa049cca."
```

#### Restrict available tools

`ALLOWED_TOOLS = None` (the default) passes through whatever the server exposes, which is usually right — the tool list is version-negotiated, so a hardcoded list silently drops tools added in later API versions. Set it, in `server/spotter3_core.py`, to a list of names to restrict the agent:

```python
ALLOWED_TOOLS = ["create_analysis_session", "send_session_message", "get_session_updates"]
```

#### Available ThoughtSpot MCP tools (Spotter 3 toolset)

| Tool | Inputs | Outputs | Description |
|------|--------|---------|-------------|
| `check_connectivity` | — | `success` | Test connectivity and authentication. Call this if other tools are failing. |
| `search_objects` | `query`, optional `types`, `owner`, `tag`, `modified_since`, `verified_only`, `limit`, `cursor` | `results`, `next_cursor`, `status` | Find existing Liveboards, Answers, Liveboard vizzes and Worksheets by name. Returns identifiers and metadata only — never data, and it runs no queries. |
| `create_analysis_session` | `data_source_id` _(optional)_ | `analytical_session_id` | Start an analytical session. Omit `data_source_id` to let the Analytics Agent pick a source. Sessions are conversational — reuse one for follow-ups. |
| `send_session_message` | `analytical_session_id`, `message`, `additional_context` _(optional)_ | `success` | Ask a natural-language question. The answer is not returned here — it arrives via `get_session_updates`. Use `additional_context` for background the Agent could not know (e.g. "fiscal year starts in April"). |
| `get_session_updates` | `analytical_session_id` | `session_updates` (list), `is_done` | Incremental updates from the session. **This server polls it to completion for you** and returns one consolidated result. |
| `create_dashboard` | `title`, `answers` (list of `{answer_id, title}`), `note_tile` | `link` | Create a dashboard from answers. `note_tile` is raw single-line HTML. Returns a URL. |
| `list_orgs` / `switch_org` | — / `org_id` | `orgs` / `success`, `active_org_id` | OAuth-only; not exposed on the `/token/*` endpoint this example uses. |

**`session_update` fields** (items in `session_updates`):

| Field | Present when | Description |
|-------|--------------|-------------|
| `type` | always | `text`, `text_chunk`, `answer`, or `step_notification` |
| `is_thinking` | always | Whether this update is part of the Agent's reasoning rather than its final answer. The server shows reasoning *steps* in the UI as status text and passes the reasoning prose to the model. The chat-history backend also keeps both for the **Show work** section. |
| `text` | `text`, `text_chunk`, `step_notification` | Message text. Consecutive `text_chunk` values are concatenated by the server before the model sees them. |
| `answer_id` | `answer` | Identifier to pass to `create_dashboard`. |
| `answer_title` | `answer` | Human-readable title. |
| `answer_data_source_id` | `answer` | Data source the answer was built on. |
| `answer_query` | `answer` | The search query the Agent used. |
| `iframe_url` | `answer` | Embeddable URL. Streamed to the browser; **stripped from the model's tool result** since the UI renders it. |

---

## Adding Chat History

### How chat history works

This is the big picture, with no code. The developer detail follows.

**The goal.** A user closes the app, comes back tomorrow, opens yesterday's chat and sees the same questions, replies and charts. They can also ask a follow-up question.

**Words used here**

| Word | Meaning |
|------|---------|
| Chat | One conversation in your app: the list in the sidebar. |
| Session | ThoughtSpot's side of the conversation, created by `create_analysis_session`. Its id (`analytical_session_id`) is the "conversation id" the Visual Embed SDK asks for. |
| Answer | One chart. ThoughtSpot calls charts *answers*, so the code says `answer`. |
| `answer_index` | A chart's position in its session: the first chart is 0, the next is 1, and so on. |

**How a chart comes back.** Think of a session as a notebook and its charts as numbered pages. ThoughtSpot keeps the notebook. Your app only remembers which notebook (the session id) and which page (`answer_index`). To show the chart again, the app gives both to the SDK, and ThoughtSpot draws the chart fresh, with today's data.

**What to save**

| Save this | Why |
|-----------|-----|
| Every question and reply, in order | To show the chat again, and so the AI keeps the context for follow-ups. |
| For each reply: the session it used, and how many questions it sent to it | ThoughtSpot stores one message per question. The count says which of the session's messages belong to which reply. |
| For each chart: a placeholder holding its session id | So each chart is looked up in its own notebook. |

**What this example does not save:** the chart link (`iframe_url`) or the chart title. (The saved copy of the AI's own working notes, `claude_messages`, can still contain chart titles from ThoughtSpot's replies. Only what the screen shows, the `turns` table, leaves them out.)

#### Saving the chart link instead

The new SDK also accepts a saved `iframe_url`, so you do not have to count charts. Save the link exactly as the MCP server returned it, and put it in an iframe again when the chat is reopened:

- The chart shows the latest saved edit to the person who asked the question. You do not need to update the link after an edit. In a shared chat, others may see the original chart, or an error after 7 hours.
- A chart opened more than 7 hours after it was made runs again on current data, and an edited chart can run again sooner. Its numbers can change. The SDK adds a tooltip that says so to charts older than 7 hours. Change its text with `staleAnswerNoticeText`, or turn it off with `suppressStaleAnswerNotice`.
- The link must have `tsmcpConvId` and `tsmcpCreatedAt` in it. The MCP server adds both. A link saved without them stops working after about 8 hours.
- A chart that cannot be loaded shows "This answer could not be loaded." Change the text with `unresolvedAnswerNoticeText`.

This example still saves the session id and counts, which works too. Reopened chats show saved edits either way.

#### A chat can span several sessions (Orgs)

Usually a chat uses one session. But a session belongs to the ThoughtSpot Org it was created in. If the user's token moves to another Org mid-chat, the old session rejects new questions, so the agent opens a new session and later charts go into that new notebook. That is why the session is saved **with each reply and each chart**, and why charts are numbered **within their own session**. With one id per chat, a chart from the second session would be looked up in the first one and come back as the wrong chart, or not at all.

When the chat is reopened, a chart loads only if the viewer's token is in that chart's Org. A chart from another Org cannot be rebuilt, so the Visual Embed SDK shows "This answer could not be loaded." in its place (SDK 1.54.1 or later; change the text with `unresolvedAnswerNoticeText`). Older SDKs instead reloaded the chart in a loop.

#### Example: one chat, start to finish

A user asks three questions in one chat, and switches Org after the first.

**1. While chatting**

| # | User's Org | Question | What the agent does | Charts |
|---|------------|----------|---------------------|--------|
| 1 | Org A | "total sales by year" | Creates session `S1` and asks 1 question. | 1 |
| 2 | Org B | "total sales by region" | Tries `S1`; ThoughtSpot rejects it (it belongs to Org A). Creates session `S2` and asks 1 question. | 1 |
| 3 | Org B | "total sales by month" | Asks in `S2`. The first answer is not usable, so it asks again. ThoughtSpot accepts both: 2 questions. | 1 |

**2. What gets saved** (one row per reply in the `turns` table)

| Reply | `analytical_session_id` | `ts_message_counts` | `answers` |
|-------|-------------------------|---------------------|-----------|
| 1 | `S1` | `{"S1": 1}` | `[{"analytical_session_id": "S1"}]` |
| 2 | `S2` | `{"S2": 1}` | `[{"analytical_session_id": "S2"}]` |
| 3 | `S2` | `{"S2": 2}` | `[{"analytical_session_id": "S2"}]` |

Reply 2's rejected question to `S1` is not counted: ThoughtSpot stored nothing for it.

**3. When the chat is reopened**, the server asks ThoughtSpot for each session's messages and numbers the charts within each session:

- `S1` has 1 message. Reply 1 owns it, so its chart is `S1`, page 0.
- `S2` has 3 messages. Reply 2 owns message 1 (chart: `S2`, page 0). Reply 3 owns messages 2 and 3 (chart: `S2`, page 1).

The browser turns each chart into a link for the SDK:

```
Reply 1:  https://<your-thoughtspot>/v2/?tsmcp=true&tsmcpConversationId=S1&tsmcpAnswerIndex=0
Reply 2:  https://<your-thoughtspot>/v2/?tsmcp=true&tsmcpConversationId=S2&tsmcpAnswerIndex=0
Reply 3:  https://<your-thoughtspot>/v2/?tsmcp=true&tsmcpConversationId=S2&tsmcpAnswerIndex=1
```

**4. What the viewer sees**

| Viewer's Org | Reply 1 | Reply 2 | Reply 3 |
|--------------|---------|---------|---------|
| Org A | Chart | "This answer could not be loaded." | "This answer could not be loaded." |
| Org B | "This answer could not be loaded." | Chart | Chart |

Saving one session id per chat (the first one, `S1`) would look up replies 2 and 3 in `S1`, where their charts do not exist, so both would be lost. And assuming one question per reply would push every chart after reply 3's retry onto the wrong page.

**Why ask ThoughtSpot to count, instead of trusting your own count?** If a user closes the browser while a chart is still loading, ThoughtSpot still finishes that chart, but your app never sees it. ThoughtSpot's count is always complete, so every later chart keeps the right number.

**Captions:** a reopened chat shows charts without their title captions, because titles are no longer saved. Live chats still show them.

**Finding a chart's page number from its link.** Each chart link from the MCP server looks like this:

```
https://<your-thoughtspot>/?tsmcp=true#/embed/conv-assist-answer?sessionId=7272...&genNo=2&acSessionId=2bfd...&acGenNo=1
```

1. From the link, note `sessionId` and `genNo`. Together they name one chart.
2. Ask ThoughtSpot for the session's full list of messages, using the session id.
3. Go through the messages from oldest to newest. Count only the final charts. Skip the "thinking" charts the Agent drew while it worked.
4. Number the final charts 0, 1, 2, and so on, across the whole session.
5. The chart with the same `sessionId` and `genNo` as your link: its number is the page number (`answer_index`). (A chart's `answer_id` is text that contains both values, like `{"session_id":"7272...","gen_no":2}`. Read the two values out of it before comparing.)

This example does the counting for you, in `reconcile_answers()` in [`server/claude_agent_with_spotter3_mcp_server_and_chat_history.py`](server/claude_agent_with_spotter3_mcp_server_and_chat_history.py).

**Captions:** a reopened chat shows charts without their title captions, because titles are no longer saved. Live chats still show them.

**Why ask ThoughtSpot to count, instead of trusting your own count?** If a user closes the browser while a chart is still loading, ThoughtSpot still finishes that chart, but your app never sees it. ThoughtSpot's count is always complete, so every later chart keeps the right number.

### If you save replies as HTML

Some apps save each reply as one HTML string, with the chart `<iframe>` inside it. That works too. With the new SDK you can keep the original `iframe_url` in the saved HTML (see [Saving the chart link instead](#saving-the-chart-link-instead)). The steps below are for older SDKs, or for links without `tsmcpConvId`. Save the HTML with a **placeholder** where the chart link was, then swap in a fresh link when the chat is reopened.

**When saving a reply:** (build the saved HTML from the AI's reply, before the charts load. Do not copy it from the page afterwards: the SDK has already replaced the links by then.)

1. Find each chart link (`iframe_url`) in the HTML.
2. Work out that chart's page number (`answer_index`) with the 5 steps above. Do this once the reply is complete.
3. Replace the link with a placeholder that holds the number, for example `{{TS_CHART:3}}`.
4. Save the HTML and the conversation id.

> **Orgs:** save the conversation id **with each reply**, not once per chat: it is the id of the session that produced that reply's charts (see [A chat can span several sessions](#a-chat-can-span-several-sessions-orgs)). The steps below use that reply's id, and count `N` within that session.

**When reopening the chat:**

1. Load the saved HTML.
2. Replace each `{{TS_CHART:N}}` with this link, putting in your ThoughtSpot address, the conversation id and the number `N`:

   ```
   https://<your-thoughtspot>/v2/?tsmcp=true&tsmcpConversationId=<conversation id>&tsmcpAnswerIndex=N
   ```

3. Show the HTML. Start the SDK's `startAutoMCPFrameRenderer` first (see [step 6](#6-render-the-charts-with-the-visual-embed-sdk)), then add the HTML to the page. The SDK only upgrades iframes added after it starts. It does not upgrade ones already on the page, or ones whose link you change later. It finds the link and draws the chart fresh.

What the HTML looks like at each stage:

```html
<!-- 1. From the MCP server (link expires in about 8 hours) -->
<iframe src="https://<your-thoughtspot>/?tsmcp=true#/embed/conv-assist-answer?sessionId=7272...&genNo=2&acSessionId=2bfd...&acGenNo=1"></iframe>

<!-- 2. Saved in your database -->
<iframe src="{{TS_CHART:3}}" srcdoc="Loading chart…"></iframe>

<!-- 3. Shown when the chat is reopened -->
<iframe src="https://<your-thoughtspot>/v2/?tsmcp=true&tsmcpConversationId=<conversation id>&tsmcpAnswerIndex=3" srcdoc="Loading chart…"></iframe>
```

For developers, the same thing in Python. `answer_index_for(url)` stands for the 5 steps above:

```python
import re
from html import unescape as html_unescape  # links inside HTML write & as &amp;
from urllib.parse import quote

IFRAME_SRC = re.compile(r'src="([^"]*tsmcp=true[^"]*)"')
PLACEHOLDER = re.compile(r"\{\{TS_CHART:(\d+)\}\}")

def to_saved_html(html: str) -> str:
    """Before saving: swap each chart link for a placeholder."""
    return IFRAME_SRC.sub(
        lambda m: f'src="{{{{TS_CHART:{answer_index_for(html_unescape(m[1]))}}}}}"', html
    )

def to_display_html(html: str, ts_host: str, conversation_id: str) -> str:
    """When reopening: swap each placeholder for a fresh chart link."""
    def fresh_link(m: re.Match) -> str:
        return (f"{ts_host}/v2/?tsmcp=true&tsmcpConversationId={quote(conversation_id, safe='')}"
                f"&tsmcpAnswerIndex={m[1]}")
    return PLACEHOLDER.sub(fresh_link, html)
```

Good to know:

- **Why work out the number when saving, not later?** The saved HTML holds only the charts the user actually saw. Numbering them from ThoughtSpot's list at save time keeps each number right, even if an earlier reply was cut off.
- **Add `srcdoc="Loading chart…"` to the iframe.** It is what the user sees until the chart is ready. Without it, the new SDK shows its own loading placeholder; with an older SDK, the browser opens the link itself and shows a login error for a few seconds.
- **Chart shows "not logged in"?** The iframe must keep `tsmcp=true` in its link, and the SDK must be running on the page. Otherwise the browser opens ThoughtSpot itself, with no login. Also check that your site is on ThoughtSpot's CORS and frame-ancestors allowlists. See [Troubleshooting](#troubleshooting).
- **Only links on your own ThoughtSpot address** should be turned back into charts. Treat anything else in saved HTML as untrusted.

**Customer impact:** if you need charts to last longer than ThoughtSpot keeps conversations, this approach can't provide it. Once ThoughtSpot removes a conversation, its charts cannot be rebuilt, though the saved messages still show.

The rest of this section is the technical detail for developers.

`claude_agent_with_spotter3_mcp_server_and_chat_history.py` is the same agent plus a persistent chat history, so conversations survive a restart and the UI can list, reopen and delete them. Run it instead of `claude_agent_with_spotter3_mcp_server`:

```bash
uvicorn claude_agent_with_spotter3_mcp_server_and_chat_history:app --reload --port 8001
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
| `turns` | `role`, `content`, `answers`, `work` | What the UI renders. `answers` holds one placeholder per chart with only its `analytical_session_id` - not its `iframe_url` or title. `work` holds the Analytics Agent's steps for **Show work**; `db_init()` adds the column to databases created before it existed. |
| | `analytical_session_id` | The session this reply came from (assistant turns). A chat can span sessions after an Org switch. `db_init()` adds the column to older databases and fills it once from the chat's session. |
| | `ts_message_counts` | JSON `{session id: questions}`: the questions ThoughtSpot accepted from this reply, per session. ThoughtSpot stores one message per question, and a reply can ask none (a greeting), several (the agent retries) or two sessions (an Org switch mid-reply), so `reconcile_answers()` pairs replies with messages by these counts. They are counted as each question is accepted (the `session_message` event), so a turn that fails or is cancelled afterwards still records them. Rows saved before this column existed have none and count as one question to the reply's session. |

`turns` cascades on delete (`PRAGMA foreign_keys=ON`), so removing a conversation removes its transcript.

### Replaying charts

A reopened chat re-runs its charts against current data. `GET /api/conversations/{id}` gives every stored answer its `analytical_session_id` and an `answer_index` - its position in that session - and the client builds an embed URL from `tsmcpConversationId` (the answer's `analytical_session_id`) plus `tsmcpAnswerIndex`. The SDK resolves that to a live answer.

The index must count the way ThoughtSpot counts, so `reconcile_answers()` asks ThoughtSpot how many answers each turn holds (`/api/rest/2.0/ai/agent/conversations/{id}/messages`, once per session the chat used) and pads the stored placeholders to match. A session ThoughtSpot will not return (a 4xx, for example one in another Org) keeps its stored placeholders, so the SDK shows its notice for those charts instead of dropping them. If ThoughtSpot is unavailable (5xx or timeout, after one retry), opening the chat fails with 503 instead: numbering charts without ThoughtSpot's count could show the wrong chart. The `reconcile_answers()` docstring also lists the steps to get an `answer_index` from a live `iframe_url`. That call is why opening a stored chat takes a few seconds; the UI shows a loading indicator meanwhile.

`jsonable()` serializes the Claude history with `model_dump(mode="json")` rather than by hand. That matters for thinking blocks: their `signature` must come back **unchanged** on replay, and a hand-rolled `{"type", "text"}` mapping would drop it.

### What gets written when

```
POST /api/chat  →  create conversation row (first turn only)
                →  insert user turn
                →  run the agent loop, recording every SSE event
   done / error →  insert assistant turn (text + answers + its analytical_session_id
                     + ts_message_counts, counted from session_message events)
                →  save claude_messages + the chat's latest analytical_session_id
```

`StreamRecorder` fans each SSE event out to both the browser and the transcript, so a reopened conversation renders from exactly the events the live one received. The assistant turn is written on the error paths too — the user turn is already stored, and skipping it would leave a question with no visible answer.

In-memory `conversations` / `analytical_sessions` dicts stay as a hot cache in front of SQLite; a miss (after a restart, say) falls back to the stored state.

### Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/conversations` | List conversations, newest first. Returns `id`, `title`, timestamps, `turn_count`. |
| `GET` | `/api/conversations/{id}` | One conversation with its `turns` (each `role`, `content`, `analytical_session_id`, `answers` with `analytical_session_id` and `answer_index`, `work`, `work_answer_ids`). |
| `GET` | `/api/conversations/{id}/work-answers/{answer_id}?session_id=` | Fresh `frame_params` for one thinking answer, so an expanded **Visualized data** row can render it. `session_id` is the turn's session; it must be one the chat used. |
| `PATCH` | `/api/conversations/{id}` | Rename. Body: `{"title": "..."}`. |
| `DELETE` | `/api/conversations/{id}` | Delete the conversation and its turns. |
| `GET` | `/api/ts-token` | A freshly minted ThoughtSpot token for the Visual Embed SDK (both servers). |
| `GET` | `/api/tools` | Debug: the MCP tool list for the current token and API version (both servers). |

### Limits of this example

- **Charts last only as long as ThoughtSpot keeps the conversation.** If you need charts to last longer, this approach can't provide it. Once ThoughtSpot removes a conversation, its charts cannot be rebuilt, though the saved messages still show.
- **No auth and no per-user scoping.** Every conversation in the file is visible to every caller. Add a user id column and filter on the authenticated user before this goes anywhere real.
- **No pruning.** `claude_messages` grows with every turn. For long-lived chats, add [context editing or compaction](https://docs.anthropic.com) rather than replaying an unbounded history.
- **Single process.** SQLite in WAL mode is fine for one uvicorn worker; use a real database if you run several.
- **Chats saved before per-reply sessions.** The upgrade pins each old reply to the chat's session at that moment and counts it as one question. A chat that had already spanned two sessions, or where the agent had retried, cannot be repaired: nothing recorded which reply used which session.
- **Show work in a reply that spans two sessions** only reloads the queries from the reply's last session.

## Project Structure

```
python-react-agent-simple-ui/
├── .env                                                           # Shared env vars (create from env.template)
├── env.template                                                   # Environment variable template
├── server/
│   ├── spotter3_core.py                                           # the agent: tokens, MCP session, Claude tool loop, SSE
│   ├── claude_agent_with_spotter3_mcp_server.py                   # /api/chat with in-memory history
│   ├── claude_agent_with_spotter3_mcp_server_and_chat_history.py  # /api/chat + SQLite history, /api/conversations*
│   ├── chat_history.db                                            # created on first run (gitignored)
│   └── requirements.txt                                           # Python dependencies
├── client/
│   ├── package.json                                               # Node dependencies; `npm run typecheck`
│   ├── tsconfig.json                                              # TypeScript config (type-check only; Vite builds)
│   ├── vite.config.js                                             # Vite config with API proxy + envDir
│   ├── index.html                                                 # HTML entry point, and the panel the chart editor opens in
│   └── src/
│       ├── main.tsx                                               # React entry point
│       ├── App.tsx                                                # Chat UI component
│       ├── App.css                                                # Styles
│       └── vite-env.d.ts                                          # Types for import.meta.env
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
- Has a **light / dark toggle** in the header. The choice is remembered in `localStorage`; until you pick one the app follows the system theme. The app palette is CSS variables in `App.css`, and the charts follow through `--ts-var-*` variables (see [Visual embed customization](#visual-embed-customization)). Toggling re-creates the charts on screen, so stored ones load again.
- Shows a **chat history sidebar** when the backend exposes `/api/conversations` — click to reopen a chat (charts and all), `×` to delete. A loading indicator shows while a stored chat is fetched. Against the backend without history the probe fails and the sidebar is simply not rendered.

### Chart rendering with `startAutoMCPFrameRenderer`

Every `iframe_url` the MCP server returns carries a `tsmcp=true` query parameter. `startAutoMCPFrameRenderer` puts a `MutationObserver` on `document.body`, finds any iframe with that marker, and replaces it in place with a fully configured ThoughtSpot embed — merging the SDK's embed params (auth, styling, host) with the ones already on the URL. For a live answer the app just passes the `iframe_url` through; it builds an embed URL itself only when an answer arrives without one (see `answerSrc()` below).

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
  // rewrite the markup, which throws away the embed and re-resolves the answer.
  const [markup] = useState(() => ({ __html: html }));
  return <div dangerouslySetInnerHTML={markup} />;
}

<AnswerFrame key={html} html={html} />  // html = answerHtml(answer, sessionId)
```

Keep that prop object stable. An inline `dangerouslySetInnerHTML={{ __html: ... }}` is re-applied on every re-render of the message list - every keystroke and every streamed delta - and each time the renderer resolves the chart from scratch (two ThoughtSpot calls per chart; a stored answer's take tens of seconds).

`answerHtml()` builds the `<iframe>` from `answerSrc()`: the live `iframe_url` when there is one, else an embed route from `frame_params`, else - for a stored answer - `tsmcpConversationId` plus `tsmcpAnswerIndex`.

The placeholder iframe also carries a `srcdoc` ("Loading chart…"). `srcdoc` takes precedence over `src`, so the browser never loads the placeholder's ThoughtSpot URL itself - the renderer only reads it. The new SDK sets its own placeholder on frames that have no `srcdoc`, and you can change it with `loadingPlaceholderHtml`. With an older SDK, a frame without `srcdoc` loads ThoughtSpot unauthenticated until the swap: ThoughtSpot redirects it to the SSO login, which refuses to be framed, so the frame shows an error and the console fills with CSP `frame-ancestors` violations. For a stored answer that window is the renderer's two conversation-service calls - 25-35 s on a loaded cluster.

### Let users edit charts

Users can change a chart without leaving your app. For example, a sales manager asks for sales by region and gets five regions. They click **Edit**, filter out West and click **Done**. The chart now shows four regions, and it still does when they open the chat again.

**What you need**

- ThoughtSpot Cloud 26.12.0.cl or later, with answer editing turned on. Ask your ThoughtSpot contact to turn it on for you.
- A Visual Embed SDK release that has `answerEditContainer`. Versions up to 1.55.2 do not have it.
- **Cookieless sign-in** (`AuthType.TrustedAuthTokenCookieless`). Other sign-in types are not supported for chart editing.
- The **Can use Spotter** privilege for every user who will edit.
- MCP `api-version` `2026-10-02` or later, or `latest`.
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
- **The agent is not told about an edit.** When it calls `get_data` again with the same `answer_id`, it gets the edited rows.
- **Look the element up before any chat renders**, as `App.tsx` does. Chat messages can contain HTML, so a later lookup by id could match something inside a message.

### Visual embed customization

ThoughtSpot embed styling is configured at the top of `client/src/App.tsx`. The same `customizations` must go to both `init()` and `startAutoMCPFrameRenderer()` - the renderer builds its own embeds, so styling passed only to `init()` does not reach the charts. `App.tsx` themes the charts through the renderer's view config (`embedViewConfig`) rather than `init()`: that way the header's light/dark toggle can change the theme (dark `--ts-var-*` variables for dark, none for light) and re-create the charts already on screen. The new SDK copies the view config once, when the renderer starts, but keeps the same `customizations` object. So change `style` inside that object, as `setEmbedTheme()` does. If you replace `customizations` with a new object, new charts keep the old theme. `getAuthToken` fetches a fresh token from `/api/ts-token` on every call (see [step 2](#2-mint-thoughtspot-tokens-on-your-server)):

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
| Old chat reopens with a blank or login-page chart (new chats are fine) | ThoughtSpot no longer holds that conversation, so the chart cannot be rebuilt. Test: `GET {ThoughtSpot host}/conversation/v2/{analytical_session_id}/public` with your token returns 404 "Conversation ... not found". How long ThoughtSpot keeps conversations is not documented here. In one test, chats from earlier that day loaded and chats from 3 days earlier returned 404. The saved messages still show; only the charts are gone. Show a "chart no longer available" note instead of an empty frame. |
| Chart shows "not logged in" or a login page | Work down this list: (1) **Your site is not allowed by ThoughtSpot.** In ThoughtSpot go to Develop > Customizations > Security Settings and add your site's address (for example `http://localhost:8000`) to both the **CORS** allowlist and the **CSP frame-ancestors** allowlist. A browser console error mentioning `/callosum/v1/session/isactive` and "CORS policy" confirms this. (2) **The SDK is not running, or started too late.** `init()` and `startAutoMCPFrameRenderer()` must run before the chart's iframe is added to the page; the SDK ignores iframes that were already there. (3) **The iframe link has no `tsmcp=true`.** Only links with it are upgraded to a logged-in chart; any other iframe loads ThoughtSpot directly and shows the login page. (4) **No token.** Open `/api/ts-token` in the browser; it must return a `token`. |
| Charts blocked / blank iframe             | The UI's origin is not in the cluster's CSP `frame-ancestors`. Serve the UI from the allowlisted origin (`http://localhost:8000` here) |
| Only legacy tools (`getAnswer`, …) appear | You are on a `/bearer/*` URL; use `/token/mcp?api-version=2026-05-01`  |
| `list_orgs` / `switch_org` missing        | Expected — they are OAuth-only and hidden on `/token/*`                |
| `ImportError: streamable_http_client`     | Old `mcp` package; `pip install -r requirements.txt` (needs `mcp>=2.1.1`) |
| Charts never appear                       | Check the browser console for the Visual Embed SDK, and that `npm install` picked up `@thoughtspot/visual-embed-sdk@1.54.1` |
| No Edit button on a chart                 | Check the list in [Let users edit charts](#let-users-edit-charts). If you pass `visibleActions`, it must include `Action.Edit` |
| New charts keep the old theme after a theme change | Change `style` inside the `customizations` object instead of replacing the object (see [Visual embed customization](#visual-embed-customization)) |
| Answers render twice                      | The model emitted its own `<iframe>` too — reinforce that rule in `SYSTEM_PROMPT` |
| History sidebar missing                   | You are running `claude_agent_with_spotter3_mcp_server`; run `claude_agent_with_spotter3_mcp_server_and_chat_history` for history |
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
