import { AppEmbed, AuthStatus, AuthType, EmbedEvent, init } from "@thoughtspot/visual-embed-sdk";

type ShareObject = { id: string; type: string };
type ShareEventData = {
  object: { id: string; type: string };
  actor?: { userId?: string; userName?: string };
  recipients: { id: string; type: string; name?: string; permission: string }[];
};
type PendingShareAction = {
  objects: ShareObject[];
  permissionsBeforeByObjectId: Record<string, Record<string, string> | null>;
  orgId: number | null;
  cleanupTimer?: ReturnType<typeof setTimeout>;
};
type Responder = ((data: unknown) => void) | undefined;

// Embeds ThoughtSpot and hooks into Share:
//   1. User clicks Share -> the Share request is intercepted (held)
//   2. While held: ask our server who had what access BEFORE  (STEP 1)
//   3. Release the request unchanged -> ThoughtSpot saves the share
//   4. EmbedEvent.Share "end" -> send one email request for all objects (STEP 2)

// THOUGHTSPOT_HOST from .env, served by the Express server
const { thoughtSpotHost: THOUGHTSPOT_HOST } = await fetch("/api/config").then((r) => r.json());

const SHARE_OPERATION_URL = "/prism/?op=Share";
const INTERCEPT_TIMEOUT_MS = 30000; // if we don't respond in time, the share fails
const PENDING_SHARE_EXPIRY_MS = 60000;
// The Prism request and EmbedEvent.Share use different names for Liveboards and Answers.
const SUPPORTED_SHARE_REQUEST_OBJECT_TYPES = new Set([
  "PINBOARD_ANSWER_BOOK",
  "QUESTION_ANSWER_BOOK",
  "FOLDER",
]);
const SUPPORTED_SHARE_EVENT_OBJECT_TYPES = new Set([
  "LIVEBOARD",
  "ANSWER",
  "FOLDER",
]);

const authEventEmitter = init({
  thoughtSpotHost: THOUGHTSPOT_HOST,
  authType: AuthType.None,
});

// The org the user is signed in to; our server's API calls must use the same org.
let currentOrgId: number | null = null;
authEventEmitter?.on(AuthStatus.SUCCESS, (sessionInfo) => {
  currentOrgId = sessionInfo.currentOrgId;
});

const appEmbed = new AppEmbed("#embed", {
  frameParams: { width: "100%", height: "100%" },
  interceptUrls: [SHARE_OPERATION_URL], // pause the Share request so we can look first
  interceptTimeout: INTERCEPT_TIMEOUT_MS,
  showPrimaryNavbar: true,
});

const pendingShareActions: PendingShareAction[] = [];

/** POSTs JSON to our own server and returns the parsed response. */
async function postJson(url: string, requestBody: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
  });
  if (!response.ok) throw new Error(`Request to ${url} failed with status ${response.status}`);
  return response.json();
}

const releaseRequest = (responder: Responder) => responder?.({ data: { execute: true } });

// STEP 1 — the Share request is paused here until responder() is called.
appEmbed.on(EmbedEvent.ApiIntercept, async (payload, responder) => {
  const interceptedRequest = payload?.data ?? payload;
  let requestBody = interceptedRequest.init?.body;
  if (typeof requestBody === "string") requestBody = JSON.parse(requestBody);
  // Share request variables: objects [{ id, type }], permissions [{ entityId, shareMode }]
  const shareVariables = requestBody?.variables;

  const isShareRequest =
    String(interceptedRequest.input).includes("op=Share") &&
    Array.isArray(shareVariables?.objects) &&
    Array.isArray(shareVariables?.permissions);

  // Not the Share call: let it through unchanged (always respond, or it times out).
  if (!isShareRequest) return releaseRequest(responder);

  const supportedObjects = shareVariables.objects.filter(
    (object: { id?: string; type?: string }): object is ShareObject =>
      Boolean(object?.id && object.type && SUPPORTED_SHARE_REQUEST_OBJECT_TYPES.has(object.type)),
  );
  if (supportedObjects.length === 0) {
    return releaseRequest(responder);
  }

  try {
    const { permissionsBeforeByObjectId } = await postJson("/api/share-precheck", {
      objects: supportedObjects,
      permissions: shareVariables.permissions,
      orgId: currentOrgId,
    });
    const action: PendingShareAction = {
      objects: supportedObjects,
      permissionsBeforeByObjectId,
      orgId: currentOrgId,
    };
    action.cleanupTimer = setTimeout(() => removePendingShareAction(action), PENDING_SHARE_EXPIRY_MS);
    pendingShareActions.push(action);
  } catch (error) {
    console.error("[share] precheck failed", error);
  } finally {
    releaseRequest(responder); // always release the real Share request
  }
});

function removePendingShareAction(action: PendingShareAction) {
  if (action.cleanupTimer) clearTimeout(action.cleanupTimer);
  const index = pendingShareActions.indexOf(action);
  if (index !== -1) pendingShareActions.splice(index, 1);
}

async function notify(requestBody: unknown) {
  try {
    await postJson("/api/share-notify", requestBody);
  } catch (error) {
    console.error("[share] share-notify failed", error);
  }
}

// STEP 2 — fires only when the supported share succeeded.
appEmbed.on(EmbedEvent.Share, async (payload) => {
  if (payload?.status !== "end" || !payload.data?.object) return;
  const sharedObject = payload.data.object;
  if (!SUPPORTED_SHARE_EVENT_OBJECT_TYPES.has(sharedObject.type)) return;
  const action = pendingShareActions.find(
    (pending) => pending.objects.some((object) => object.id === sharedObject.id),
  );
  if (!action) return;

  removePendingShareAction(action);
  // The intercepted request has one recipient-permission list for all its objects.
  const event = payload.data as ShareEventData;
  const shares = action.objects.map((object) => ({
    ...event,
    object,
    permissionsBefore: action.permissionsBeforeByObjectId[object.id] ?? null,
  }));
  await notify({ shares, orgId: action.orgId });
});

appEmbed.render();
