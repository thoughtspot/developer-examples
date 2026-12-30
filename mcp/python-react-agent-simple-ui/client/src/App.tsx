import {
  useState,
  useRef,
  useEffect,
  useCallback,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import {
  init,
  AuthType,
  startAutoMCPFrameRenderer,
  type AutoMCPFrameRendererViewConfig,
  type CustomisationsInterface,
} from "@thoughtspot/visual-embed-sdk";
import {
  getTheme,
  subscribeToTheme,
  toggleTheme,
  useTheme,
  type Theme,
} from "./theme";

/** One chart the Analytics Agent produced - streamed live, or reopened from history. */
interface Answer {
  answer_id?: string | null;
  title?: string | null;
  query?: string | null;
  /**
   * The chart's embed URL, exactly as it arrived. It is stored and rendered as it is:
   * once the answer's session expires (8 hours), the Visual Embed SDK regenerates the
   * answer from the ids the URL carries.
   */
  iframe_url?: string | null;
}

/**
 * One step of the Analytics Agent's own work, as the Spotter MCP server reports it:
 * a progress note, a stretch of its reasoning, or a query it tried before settling
 * on the answer. Not Claude's reasoning.
 */
interface WorkStep {
  kind: "step" | "thought" | "query";
  text: string;
  query?: string | null;
  /** A query's chart, stored and rendered like an answer's (see `Answer.iframe_url`). */
  iframe_url?: string | null;
}

type Role = "user" | "assistant";

interface Message {
  role: Role;
  content: string;
  answers?: Answer[];
  work?: WorkStep[];
  isError?: boolean;
}

interface ConversationSummary {
  id: string;
  title: string;
}

interface ConversationDetail {
  id: string;
  turns?: {
    role: Role;
    content: string;
    answers?: Answer[];
    work?: WorkStep[];
  }[];
}

/** Server-sent events on the /api/chat stream. */
type StreamEvent =
  | { type: "delta"; text: string }
  | { type: "status"; message: string }
  | ({ type: "answer" } & Answer)
  | ({ type: "work" } & WorkStep)
  | { type: "done"; response_id: string }
  | { type: "error"; message: string };

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const API_URL = "/api/chat";
const HISTORY_URL = "/api/conversations";
const TOKEN_URL = "/api/ts-token";

// The embed renders inside ThoughtSpot's own iframe, so our CSS cannot reach it - it
// only follows the `--ts-var-*` variables handed to the SDK. Keep these in step with
// App.css's dark tokens.
const DARK_SURFACE = "#171a21";
const DARK_TEXT = "#e8eaed";
const DARK_TEXT_MUTED = "#9aa0a6";
const DARK_BORDER = "#2a2f3a";

const embedDarkVariables: Record<string, string> = {
  "--ts-var-root-background": DARK_SURFACE,
  "--ts-var-root-color": DARK_TEXT,
  "--ts-var-viz-background": DARK_SURFACE,
  "--ts-var-viz-title-color": DARK_TEXT,
  "--ts-var-viz-description-color": DARK_TEXT_MUTED,
  "--ts-var-menu-background": DARK_SURFACE,
  "--ts-var-menu-color": DARK_TEXT,
  "--ts-var-menu--hover-background": DARK_BORDER,
  "--ts-var-nav-background": DARK_SURFACE,
  "--ts-var-nav-color": DARK_TEXT,
  // Spotter / conversational-answer surfaces.
  "--ts-var-spotter-input-background": DARK_SURFACE,
  "--ts-var-spotter-prompt-background": DARK_BORDER,
  "--ts-var-spotterviz-panel-background": DARK_SURFACE,
  "--ts-var-spotterviz-message-background": DARK_SURFACE,
  "--ts-var-spotterviz-input-background": DARK_SURFACE,
  "--ts-var-spotterviz-text-primary": DARK_TEXT,
  "--ts-var-spotterviz-text-secondary": DARK_TEXT_MUTED,
  "--ts-var-spotterviz-border-color": DARK_BORDER,
  "--ts-var-chip-color": DARK_TEXT,
  "--ts-var-chip-background": DARK_BORDER,
  "--ts-var-chip--measure-background": "#173b33",
  "--ts-var-chip--measure-border-color": "#173b33",
  "--ts-var-chip--attribute-background": "#1d2c4d",
  "--ts-var-chip--attribute-border-color": "#1d2c4d",
  "--ts-var-chip--date-background": "#3d2d14",
  "--ts-var-chip--date-border-color": "#3d2d14",
  "--ts-var-chip--filter-background": DARK_BORDER,
  "--ts-var-chip--filter-border-color": DARK_BORDER,
  // The answer editor (answerEditContainer). Without these its surfaces stay white
  // while the text above turns light, and most of it can no longer be read.
  "--ts-var-root-secondary-color": DARK_TEXT_MUTED,
  "--ts-var-dialog-header-background": DARK_SURFACE,
  "--ts-var-dialog-header-color": DARK_TEXT,
  "--ts-var-dialog-body-background": DARK_SURFACE,
  "--ts-var-dialog-body-color": DARK_TEXT,
  "--ts-var-dialog-footer-background": DARK_SURFACE,
  "--ts-var-sage-bar-header-background-color": DARK_SURFACE,
  "--ts-var-sage-search-box-background-color": DARK_SURFACE,
  "--ts-var-sage-search-box-font-color": DARK_TEXT,
  "--ts-var-search-bar-background": DARK_SURFACE,
  "--ts-var-search-bar-text-font-color": DARK_TEXT,
  "--ts-var-search-data-button-background": DARK_SURFACE,
  "--ts-var-search-data-button-font-color": DARK_TEXT,
  "--ts-var-search-navigation-button-background": DARK_SURFACE,
  "--ts-var-search-auto-complete-background": DARK_SURFACE,
  "--ts-var-search-auto-complete-font-color": DARK_TEXT,
  "--ts-var-search-auto-complete-subtext-font-color": DARK_TEXT_MUTED,
  "--ts-var-search-bar-auto-complete-hover-background": DARK_BORDER,
  "--ts-var-answer-data-panel-background-color": DARK_SURFACE,
  "--ts-var-answer-edit-panel-background-color": DARK_SURFACE,
  "--ts-var-list-hover-background": DARK_BORDER,
  "--ts-var-list-selected-background": DARK_BORDER,
  "--ts-var-tab-list-border-color": DARK_BORDER,
  "--ts-var-tab-background": DARK_SURFACE,
  "--ts-var-tab-color": DARK_TEXT,
  "--ts-var-source-selector-background-color": DARK_SURFACE,
  "--ts-var-source-selector-hover-color": DARK_BORDER,
  "--ts-var-answer-view-table-chart-switcher-background": DARK_BORDER,
  "--ts-var-answer-view-table-chart-switcher-active-background": DARK_SURFACE,
  "--ts-var-checkbox-background-color": DARK_SURFACE,
  "--ts-var-checkbox-border-color": DARK_TEXT_MUTED,
  "--ts-var-button--secondary-background": DARK_BORDER,
  "--ts-var-button--secondary-color": DARK_TEXT,
  "--ts-var-button--tertiary-color": DARK_TEXT,
};

// The conversational-answer content wrapper paints its own white background, and no
// `--ts-var-*` covers it - so its padding stays a white frame around a dark chart. Only
// a raw selector reaches it. The class is a CSS module, so the runtime name carries a
// hash suffix: match on substring, not equality.
//
// Checked on champagne-master-aws.thoughtspotstaging.cloud (SDK 1.52.1): the dark
// `variables` apply there and the chart frame renders dark. An earlier check on the same
// cluster found no customCSS reaching these frames at all; if that returns, the likely
// cause is the CSS customization framework being off for the org (Develop >
// Customizations), not this code.
//
// rules_UNSTABLE is exactly that - unstable. These selectors are internal ThoughtSpot
// class names and can change on a cluster upgrade, at which point the padding goes white
// again and the selector below needs re-checking against the DOM.
const embedDarkRules: Record<string, Record<string, string>> = {
  '[class*="convAssistAnswerContentContainer"]': {
    background: `${DARK_SURFACE} !important`,
    color: `${DARK_TEXT} !important`,
  },
  // The answer editor's source picker, column-list tabs and chart settings rail
  // paint their own light backgrounds and have no --ts-var for them.
  [[
    '[class*="sageDataSourcePreviewContainer"]',
    '[class*="sageDataSourceCollapseIconContainer"]',
    '[class*="sageBarDivider"]',
    '[class*="dataSourcesV2Container"]',
    '[class*="viewSwitcherTabs"]',
    '[class*="chart-settings-v2-menu-module__iconPanel"]',
    '[class*="chart-settings-v2-menu-module__menuIcon"]',
  ].join(", ")]: {
    background: `${DARK_SURFACE} !important`,
    color: `${DARK_TEXT} !important`,
  },
  '[class*="chart-settings-v2-menu-module__menuIcon"] svg': {
    fill: `${DARK_TEXT_MUTED} !important`,
  },
};

const embedDarkCustomizations: CustomisationsInterface = {
  style: {
    customCSS: {
      variables: embedDarkVariables,
      rules_UNSTABLE: embedDarkRules,
    },
  },
};

// Looked up once, before any chat renders, and handed to the SDK as the element.
// Chat messages can carry HTML, so a lookup by id later could find a look-alike.
const answerEditorPanel = document.querySelector<HTMLElement>("body > #answer-editor-panel");
const answerEditor = answerEditorPanel?.querySelector<HTMLElement>("#answer-editor") ?? null;

const showAnswerEditor = (show: boolean) => {
  if (answerEditorPanel) answerEditorPanel.hidden = !show;
};

// Closes an editor that never reports back, such as one showing an error or a sign-in
// page. Removing the editor's frame is how the SDK lets the app cancel it.
const closeAnswerEditor = () => {
  answerEditor?.replaceChildren();
  showAnswerEditor(false);
};
answerEditorPanel
  ?.querySelector("#answer-editor-close")
  ?.addEventListener("click", closeAnswerEditor);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && answerEditorPanel && !answerEditorPanel.hidden) {
    closeAnswerEditor();
  }
});

// The customizations every chart frame is built with. The renderer copies its view config
// once, when it starts, but keeps this same object. So a theme change sets `style` on it,
// and never replaces it. That themes every frame created from then on - the toggle
// re-creates the frames already on screen (see AnswerFrame). Light leaves `style` unset, so
// ThoughtSpot's own default styling applies untouched. It is not set in init() on purpose:
// init() runs once, so a theme set there could never change.
const embedCustomizations: CustomisationsInterface = {};

// Set by App, which knows the open chat. The next message tells the agent about the edit.
let onChartEdited = () => {};

const embedViewConfig: AutoMCPFrameRendererViewConfig = {
  frameParams: {
    height: "600px",
  },
  customizations: embedCustomizations,
  // Edit on a chart opens the ThoughtSpot answer editor in this app's own full-page panel
  // (#answer-editor-panel in index.html, styled in App.css). The SDK puts the editor
  // in it and takes it out again; the app only shows and hides the panel. The chart
  // refreshes by itself after a save.
  ...(answerEditor ? { answerEditContainer: answerEditor } : {}),
  onEditStart: () => showAnswerEditor(true),
  onEditEnd: ({ status, error }) => {
    showAnswerEditor(false);
    if (status === "saved") onChartEdited();
    if (status === "failed") console.error("Could not edit the chart:", error);
  },
};

const setEmbedTheme = (theme: Theme) => {
  embedCustomizations.style =
    theme === "dark" ? embedDarkCustomizations.style : undefined;
};
setEmbedTheme(getTheme());
// Registered before React subscribes to the theme, so the frames the next render creates
// already see the new palette.
const unsubscribeEmbedTheme = subscribeToTheme(() => setEmbedTheme(getTheme()));

init({
  thoughtSpotHost: import.meta.env.VITE_TS_HOST,
  authType: AuthType.TrustedAuthTokenCookieless,
  // The SDK requires a NEW token from every call - returning one constant trips its
  // duplicate-token check as soon as that token stops verifying, with no way back.
  // The backend mints a fresh short-lived token per request; no token in the bundle.
  getAuthToken: async (): Promise<string> => {
    const response = await fetch(TOKEN_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`Token request failed: ${response.status}`);
    const { token } = (await response.json()) as { token: string };
    return token;
  },
  // Fetch a replacement before the current token expires, so the embed never lands
  // in a signed-out state mid-session.
  autoLogin: true,
  // Customize the style of the ThoughtSpot embed
  // The example below will make secondary buttons square and yellow
  // As well as make the menu background yellow and the menu item hover background yellow

  // customizations: {
  //   style: {
  //     customCSS: {
  //       variables: {
  //         "--ts-var-button-border-radius": "10px",
  //         "--ts-var-button--icon-border-radius": "10px",
  //         "--ts-var-button--secondary-background": "#FDE9AF",
  //         "--ts-var-button--secondary--hover-background": "#FCD977",
  //         "--ts-var-button--secondary--active-background": "#FCC838",
  //         "--ts-var-menu-background": "#FDE9AF",
  //         "--ts-var-menu--hover-background": "#FCD977",
  //       },
  //     },
  //   },
  // },
});

// Watches the DOM for iframes whose src carries `tsmcp=true` - the marker the
// ThoughtSpot MCP server adds to every `iframe_url` - and replaces each one in place
// with a fully configured, authenticated ThoughtSpot embed. This is what lets the
// server hand us a bare URL and still get a real interactive chart.
const mcpFrameObserver = startAutoMCPFrameRenderer(embedViewConfig);

// In dev, Vite hot-reloads this module by running it again. Without this, every
// reload leaves the previous observer attached, and each one resolves every chart -
// duplicating the conversation-service calls once per reload since the page loaded.
import.meta.hot?.dispose(() => {
  mcpFrameObserver.disconnect();
  unsubscribeEmbedTheme();
});

/**
 * Add one streamed step to a turn's work. Reasoning arrives a few words per event,
 * so a `thought` continues the previous one - the server's `append_work` applies the
 * same rule, so a reopened turn matches what streamed live.
 */
const appendWork = (work: WorkStep[], step: WorkStep): WorkStep[] => {
  const last = work[work.length - 1];
  if (step.kind === "thought" && last?.kind === "thought") {
    return [...work.slice(0, -1), { ...last, text: last.text + step.text }];
  }
  return [
    ...work,
    { kind: step.kind, text: step.text, query: step.query, iframe_url: step.iframe_url },
  ];
};

/** One row of the Show work timeline. Consecutive queries fold into one row. */
type WorkRow =
  | { kind: "thought"; text: string }
  | { kind: "step"; text: string }
  | { kind: "queries"; queries: { step: WorkStep; index: number }[] };

const workRows = (work: WorkStep[]): WorkRow[] => {
  const rows: WorkRow[] = [];
  // A query's position among the turn's queries, its key in the list
  let queryIndex = 0;
  for (const step of work) {
    const text = step.text.trim();
    const last = rows[rows.length - 1];
    if (step.kind === "query") {
      const query = { step, index: queryIndex++ };
      if (last?.kind === "queries") last.queries.push(query);
      else rows.push({ kind: "queries", queries: [query] });
    } else if (text) {
      // Reasoning often arrives with leading blank lines - drop them, and skip
      // a thought that is only whitespace.
      rows.push({ kind: step.kind, text });
    }
  }
  return rows;
};

const ICON_PATHS = {
  search: "M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm3.5-1.5L14 14",
  memory:
    "M4.5 12.5a3 3 0 0 1-.4-6 4 4 0 0 1 7.8 0 3 3 0 0 1-.4 6M8 8v6m-2-2 2 2 2-2",
  chart: "M8 2v6h6A6 6 0 1 1 8 2zm2-.5A5 5 0 0 1 14.5 6H10z",
  chevron: "M6 4l4 4-4 4",
};

function WorkIcon({ name }: { name: keyof typeof ICON_PATHS }) {
  return (
    <svg className="work-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/** Picks an icon for a progress step from its wording. */
const stepIcon = (text: string): keyof typeof ICON_PATHS => {
  if (/memor/i.test(text)) return "memory";
  if (/search|context|schema/i.test(text)) return "search";
  return "chart";
};

/**
 * The chart for one query the Agent tried, rendered from its `iframe_url` like an
 * answer's - live or stored alike. Nothing is shown for a step without one.
 */
function WorkQueryChart({ step }: { step: WorkStep }) {
  const theme = useTheme();
  const html = answerHtml(step, theme);
  if (!html) return null;
  return (
    <div className="work-chart">
      <AnswerFrame key={html} html={html} />
    </div>
  );
}

/**
 * One "Visualized data" row. Its charts mount the first time it is expanded, and
 * stay mounted after - closing and reopening must not load them again.
 */
function WorkQueries({ queries }: { queries: { step: WorkStep; index: number }[] }) {
  const [opened, setOpened] = useState(false);
  const count = queries.length;
  return (
    <details
      className="work-body work-queries"
      onToggle={(e) => e.currentTarget.open && setOpened(true)}
    >
      <summary>
        {count === 1 ? "Visualized data" : `Created ${count} visualizations`}
        <WorkIcon name="chevron" />
      </summary>
      {queries.map(({ step, index }) => (
        <div key={index} className="work-query">
          {step.text && <div className="work-query-title">{step.text}</div>}
          {step.query && <code>{step.query}</code>}
          {opened && <WorkQueryChart step={step} />}
        </div>
      ))}
    </details>
  );
}

/** The Analytics Agent's steps behind an answer, collapsed until asked for. */
function ShowWork({ work, finished }: { work: WorkStep[]; finished: boolean }) {
  const rows = workRows(work);
  if (!rows.length) return null;
  return (
    <details className="show-work">
      <summary>
        Show work
        <WorkIcon name="chevron" />
      </summary>
      <ul className="work-timeline">
        {rows.map((row, i) => {
          if (row.kind === "thought") {
            return (
              <li key={i} className="work-thought">
                <span className="work-marker work-dot" />
                <div className="work-body">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {row.text}
                  </ReactMarkdown>
                </div>
              </li>
            );
          }
          if (row.kind === "step") {
            return (
              <li key={i} className="work-step">
                <span className="work-marker">
                  <WorkIcon name={stepIcon(row.text)} />
                </span>
                <div className="work-body">{row.text}</div>
              </li>
            );
          }
          return (
            <li key={i} className="work-step">
              <span className="work-marker">
                <WorkIcon name="chart" />
              </span>
              <WorkQueries queries={row.queries} />
            </li>
          );
        })}
        {finished && (
          <li className="work-step work-finished">
            <span className="work-marker work-dot" />
            <div className="work-body">Finished</div>
          </li>
        )}
      </ul>
    </details>
  );
}

const escapeAttr = (value: unknown) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/**
 * What the placeholder iframe shows until the renderer swaps it for the real embed.
 *
 * `srcdoc` takes precedence over `src`, so the browser never loads `src` itself - the
 * renderer only reads it. Without one, the frame would load ThoughtSpot directly and
 * unauthenticated, and show its login page or an error until the swap. That can take a
 * while: an answer older than its session lifetime is regenerated first, which re-runs
 * its query - 25s+ on a loaded cluster.
 *
 * The SDK adds a plain placeholder to a frame that has none, and keeps one the host
 * sets - this one is set so it matches the app's theme.
 */
const placeholderDoc = (theme: Theme) =>
  `<!doctype html><html style="color-scheme:${theme}"><body style="margin:0;` +
  "height:100vh;display:flex;align-items:center;justify-content:center;" +
  `font:14px system-ui,sans-serif;color:#9aa0a6;background:${
    theme === "dark" ? DARK_SURFACE : "#ffffff"
  }">Loading chart…</body></html>`;

/**
 * Markup for one MCP answer iframe - AnswerFrame puts it in the DOM.
 *
 * The theme is part of the markup (through the placeholder), so a theme change changes
 * the markup, and callers key AnswerFrame by it: the toggle re-creates every frame, and
 * the renderer builds each again with the new palette.
 */
const answerHtml = (answer: Answer, theme: Theme) => {
  if (!answer.iframe_url) return "";
  return `<iframe src="${escapeAttr(answer.iframe_url)}" srcdoc="${escapeAttr(
    placeholderDoc(theme),
  )}" title="${escapeAttr(
    answer.title || "ThoughtSpot answer",
  )}" style="width:100%;border:none"></iframe>`;
};

/**
 * One MCP answer's iframe, written into the DOM exactly once.
 *
 * startAutoMCPFrameRenderer swaps the iframe for the real embed via replaceWith(), so
 * React must not own that node - it owns only this wrapper, filled with
 * `dangerouslySetInnerHTML`. React re-applies that prop whenever it receives a new
 * object, and a fresh `{ __html }` literal is a new object on every render of the message
 * list - each keystroke, each streamed delta. Every re-application throws the embed away
 * and the renderer renders the answer again from scratch - and for an answer it has to
 * regenerate, that re-runs the query and takes tens of seconds.
 *
 * So the prop object is created once per mount and kept in state (which also survives
 * dev Fast Refresh). Callers key this by `html`, so a different answer gets a fresh
 * wrapper. The markup goes in before the wrapper is attached, so the renderer sees the
 * iframe once - writing it from an effect instead would show it twice, via the attached
 * container and via the iframe itself, and resolve it twice.
 */
function AnswerFrame({ html }: { html: string }) {
  const [markup] = useState(() => ({ __html: html }));
  return <div dangerouslySetInnerHTML={markup} />;
}

/** The icon for the mode a click switches to: a sun in dark mode, a moon in light. */
function ThemeIcon({ theme }: { theme: Theme }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {theme === "dark" ? (
        <>
          <circle cx="8" cy="8" r="2.75" />
          <path d="M8 1.5v1.75M8 12.75v1.75M1.5 8h1.75M12.75 8h1.75M3.4 3.4l1.25 1.25M11.35 11.35l1.25 1.25M3.4 12.6l1.25-1.25M11.35 4.65l1.25-1.25" />
        </>
      ) : (
        <path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z" />
      )}
    </svg>
  );
}

function App() {
  const theme = useTheme();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [responseId, setResponseId] = useState<string | null>(null);
  // Chat history. `historyAvailable` stays false against a backend without the
  // /api/conversations endpoints, and the sidebar simply isn't rendered.
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyAvailable, setHistoryAvailable] = useState(false);
  // The stored chat being fetched.
  const [openingId, setOpeningId] = useState<string | null>(null);
  // Bumped on every open / new chat, so only the latest request's response lands.
  const openRequestRef = useRef(0);
  // Chats with a chart edit the agent has not been told about. "" is a chat with no id yet.
  const editedChatsRef = useRef(new Set<string>());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const refreshConversations = useCallback(async () => {
    try {
      const response = await fetch(HISTORY_URL);
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as {
        conversations?: ConversationSummary[];
      };
      setConversations(data.conversations || []);
      setHistoryAvailable(true);
    } catch {
      setHistoryAvailable(false);
    }
  }, []);

  useEffect(() => {
    refreshConversations();
  }, [refreshConversations]);

  useEffect(() => {
    onChartEdited = () => editedChatsRef.current.add(responseId ?? "");
    return () => {
      onChartEdited = () => {};
    };
  }, [responseId]);

  // Reopen a stored conversation. Stored turns keep each chart's `iframe_url`, so the
  // charts come back as embeds, rendered from the same URLs as when they streamed.
  const openConversation = useCallback(
    async (id: string) => {
      if (isLoading) return;
      const request = ++openRequestRef.current;
      setOpeningId(id);
      setStatus("");
      try {
        const response = await fetch(`${HISTORY_URL}/${id}`);
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as ConversationDetail;
        // Another chat was opened, or a new one started, while this was loading.
        if (request !== openRequestRef.current) return;
        setMessages(
          (data.turns || []).map((turn) => ({
            role: turn.role,
            content: turn.content,
            answers: turn.answers || [],
            work: turn.work || [],
          })),
        );
        setResponseId(data.id);
        setStatus("");
      } catch (error) {
        if (request !== openRequestRef.current) return;
        setStatus(`Could not open that conversation: ${errorMessage(error)}`);
      } finally {
        if (request === openRequestRef.current) setOpeningId(null);
      }
    },
    [isLoading],
  );

  const deleteConversation = useCallback(
    async (id: string, event: MouseEvent) => {
      event.stopPropagation();
      if (id === openingId) {
        // Deleting the chat that is still loading: drop the load too.
        openRequestRef.current++;
        setOpeningId(null);
      }
      await fetch(`${HISTORY_URL}/${id}`, { method: "DELETE" });
      if (id === responseId) {
        setMessages([]);
        setResponseId(null);
      }
      refreshConversations();
    },
    [responseId, openingId, refreshConversations],
  );

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, status, scrollToBottom]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height =
        Math.min(textareaRef.current.scrollHeight, 150) + "px";
    }
  }, [input]);

  const sendMessage = async () => {
    // While a stored chat loads, a send would go to the previous conversation and
    // its reply would land in the one being opened.
    if (!input.trim() || isLoading || openingId) return;

    const userMessage = input.trim();
    const editedChats = editedChatsRef.current;
    const chartsEdited = editedChats.has(responseId ?? "") || editedChats.has("");
    editedChats.delete(responseId ?? "");
    editedChats.delete("");
    setInput("");
    setIsLoading(true);
    setStatus("Thinking...");

    setMessages((prev) => [
      ...prev,
      { role: "user", content: userMessage },
      { role: "assistant", content: "", answers: [], work: [] },
    ]);

    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: userMessage,
          response_id: responseId,
          charts_edited: chartsEdited,
        }),
      });

      if (!response.ok) {
        throw new Error(`Server error: ${response.status}`);
      }

      if (!response.body) throw new Error("Server sent an empty response");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;

          try {
            const data = JSON.parse(line.slice(6)) as StreamEvent;

            switch (data.type) {
              case "delta":
                setStatus("");
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  updated[updated.length - 1] = {
                    ...last,
                    content: last.content + data.text,
                  };
                  return updated;
                });
                break;
              case "status":
                setStatus(data.message);
                break;
              // An answer the Analytics Agent produced. The server streams these as
              // soon as they arrive, so charts appear while the agent is still working.
              case "answer": {
                // An answer without a URL has no chart to show.
                const src = data.iframe_url;
                if (!src) break;
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  const answers = last.answers || [];
                  if (answers.some((a) => a.iframe_url === src)) return prev;
                  updated[updated.length - 1] = {
                    ...last,
                    answers: [...answers, data],
                  };
                  return updated;
                });
                break;
              }
              case "work":
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  updated[updated.length - 1] = {
                    ...last,
                    work: appendWork(last.work || [], data),
                  };
                  return updated;
                });
                break;
              case "done":
                setResponseId(data.response_id);
                setStatus("");
                // The server has written the turn by the time it sends `done`.
                refreshConversations();
                break;
              case "error":
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  updated[updated.length - 1] = {
                    role: "assistant",
                    content: `Error: ${data.message}`,
                    answers: last.answers || [],
                    work: last.work || [],
                    isError: true,
                  };
                  return updated;
                });
                break;
            }
          } catch {
            /* skip malformed lines */
          }
        }
      }
    } catch (error) {
      if (chartsEdited) editedChats.add(responseId ?? "");
      setMessages((prev) => {
        const updated = [...prev];
        if (updated.length > 0) {
          updated[updated.length - 1] = {
            role: "assistant",
            content: `Failed to connect to server: ${errorMessage(error)}`,
            isError: true,
          };
        }
        return updated;
      });
    } finally {
      setIsLoading(false);
      setStatus("");
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const startNewChat = () => {
    // Drop any chat still loading, so it doesn't replace the new one when it lands.
    openRequestRef.current++;
    setOpeningId(null);
    setMessages([]);
    setResponseId(null);
    setStatus("");
    setInput("");
  };

  return (
    <div className="shell">
      {historyAvailable && (
        <aside className="sidebar">
          <button className="new-chat-btn sidebar-new" onClick={startNewChat}>
            + New chat
          </button>
          <nav className="conversation-list">
            {conversations.length === 0 ? (
              <p className="sidebar-empty">No saved chats yet</p>
            ) : (
              conversations.map((conversation) => (
                <button
                  key={conversation.id}
                  className={`conversation${
                    conversation.id === (openingId ?? responseId) ? " active" : ""
                  }${conversation.id === openingId ? " loading" : ""}`}
                  onClick={() => openConversation(conversation.id)}
                  disabled={isLoading}
                  aria-busy={conversation.id === openingId}
                >
                  <span className="conversation-title">
                    {conversation.title}
                  </span>
                  <span
                    className="conversation-delete"
                    role="button"
                    tabIndex={0}
                    aria-label="Delete conversation"
                    onClick={(event) =>
                      deleteConversation(conversation.id, event)
                    }
                  >
                    ×
                  </span>
                </button>
              ))
            )}
          </nav>
        </aside>
      )}

      <div className="app">
        <header className="header">
          <div className="header-inner">
            <h1>ThoughtSpot Agent</h1>
            <div className="header-actions">
              {messages.length > 0 && (
                <button className="new-chat-btn" onClick={startNewChat}>
                  New Chat
                </button>
              )}
              <button
                className="theme-toggle"
                onClick={toggleTheme}
                aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
                title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              >
                <ThemeIcon theme={theme} />
              </button>
            </div>
          </div>
        </header>

        <main className="chat-area">
          {openingId ? (
            <div className="chat-loading" role="status" aria-live="polite">
              <span className="spinner" aria-hidden="true" />
              <p>Loading conversation…</p>
            </div>
          ) : messages.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">TS</div>
              <h2>Ask anything about your data</h2>
              <p>
                Powered by ThoughtSpot and Claude. Ask questions and get
                insights from your connected data sources.
              </p>
            </div>
          ) : (
            <div className="messages">
              {messages.map((msg, i) => (
                <div
                  key={i}
                  className={`message ${msg.role}${msg.isError ? " error" : ""}`}
                >
                  <div className="avatar">
                    {msg.role === "user" ? "U" : "TS"}
                  </div>
                  <div className="bubble">
                    {msg.role !== "assistant" ? (
                      <p>{msg.content}</p>
                    ) : (
                      <>
                        {!!msg.work?.length && (
                          <ShowWork
                            work={msg.work}
                            // The last turn is still streaming while a send is in flight.
                            finished={!(isLoading && i === messages.length - 1)}
                          />
                        )}
                        {(msg.answers || []).map((answer, index) => {
                          const html = answerHtml(answer, theme);
                          return (
                            <figure className="answer" key={answer.iframe_url ?? index}>
                              {answer.title && (
                                <figcaption>{answer.title}</figcaption>
                              )}
                              {html ? (
                                <AnswerFrame key={html} html={html} />
                              ) : (
                                // Saved before this app stored each chart's URL.
                                <p className="answer-unavailable">
                                  This chart is no longer available. Ask the question
                                  again to get a new one.
                                </p>
                              )}
                            </figure>
                          );
                        })}
                        {msg.content ? (
                          // rehypeRaw so an <iframe> the model emits itself still renders.
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            rehypePlugins={[rehypeRaw]}
                          >
                            {msg.content}
                          </ReactMarkdown>
                        ) : (
                          !(msg.answers || []).length &&
                          !(msg.work || []).length && (
                            <span className="typing-cursor" />
                          )
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
              {status && (
                <div className="status-bar">
                  <span className="status-dot" />
                  <span>{status}</span>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          )}
        </main>

        <footer className="input-bar">
          <div className="input-inner">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about your data..."
              rows={1}
              disabled={isLoading || openingId !== null}
            />
            <button
              className="send-btn"
              onClick={sendMessage}
              disabled={!input.trim() || isLoading || openingId !== null}
              aria-label="Send message"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M8 12V4M8 4L4 8M8 4L12 8"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default App;
