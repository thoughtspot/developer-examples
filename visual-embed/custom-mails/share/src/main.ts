import { AppEmbed, AuthStatus, AuthType, EmbedEvent, init } from "@thoughtspot/visual-embed-sdk";

// The Share request's variables, as sent by ThoughtSpot
type ShareVariables = {
  objects: { id: string; type: string }[];
  permissions: { entityId: string; shareMode: string }[];
};
type PendingShare = {
  shareVariables: ShareVariables;
  permissionsBefore: Record<string, string> | null;
  fallbackTimer: ReturnType<typeof setTimeout>;
};
type Responder = ((data: unknown) => void) | undefined;

// Embeds ThoughtSpot and hooks into Share:
//   1. User clicks Share -> the Share request is intercepted (held)
//   2. While held: ask our server who had what access BEFORE  (STEP 1)
//   3. Release the request unchanged -> ThoughtSpot saves the share
//   4. EmbedEvent.Share "end" -> our server sends the emails  (STEP 2)

// THOUGHTSPOT_HOST from .env, served by the Express server
const { thoughtSpotHost: THOUGHTSPOT_HOST } = await fetch("/api/config").then((r) => r.json());

const SHARE_OPERATION_URL = "/prism/?op=Share";
const INTERCEPT_TIMEOUT_MS = 30000; // if we don't respond in time, the share fails

const authEventEmitter = init({
  thoughtSpotHost: THOUGHTSPOT_HOST,
  authType: AuthType.None,
});

// The org the user is signed in to; our server's API calls must use the same org.
// The user id is the sharer, for shares that send no EmbedEvent.Share (see STEP 2).
let currentOrgId: number | null = null;
let currentUserId: string | null = null;
authEventEmitter?.on(AuthStatus.SUCCESS, (sessionInfo) => {
  currentOrgId = sessionInfo.currentOrgId;
  currentUserId = sessionInfo.userGUID;
});

// Models and tables (LOGICAL_TABLE) are shared from a dialog that saves the share but
// sends no EmbedEvent.Share. If no Share event arrives this long after a share, we run
// STEP 2 ourselves from the intercepted request.
const SHARE_EVENT_WAIT_MS = 5000;

const appEmbed = new AppEmbed("#embed", {
  frameParams: { width: "100%", height: "100%" },
  interceptUrls: [SHARE_OPERATION_URL], // pause the Share request so we can look first
  interceptTimeout: INTERCEPT_TIMEOUT_MS,
  showPrimaryNavbar: true,
});

// objectId -> the held share: its request, permissions before it, and the fallback timer
const pendingShareByObjectId = new Map<string, PendingShare>();

/** POSTs JSON to our own server and returns the parsed response. */
async function postJson(url: string, requestBody: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
  });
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
    shareVariables?.objects &&
    shareVariables?.permissions;

  // Not the Share call: let it through unchanged (always respond, or it times out).
  if (!isShareRequest) return releaseRequest(responder);

  try {
    const { objectId, permissionsBefore } = await postJson("/api/share-precheck", {
      objects: shareVariables.objects,
      permissions: shareVariables.permissions,
      orgId: currentOrgId,
    });
    if (objectId) {
      clearTimeout(pendingShareByObjectId.get(objectId)?.fallbackTimer);
      pendingShareByObjectId.set(objectId, {
        shareVariables,
        permissionsBefore,
        fallbackTimer: setTimeout(() => notifyWithoutShareEvent(objectId), SHARE_EVENT_WAIT_MS),
      });
    }
  } catch (error) {
    console.error("[share] precheck failed", error);
  } finally {
    releaseRequest(responder); // always release the real Share request
  }
});

/** Takes the held share for an object off the list, and stops its fallback timer. */
function takePendingShare(objectId: string) {
  const pendingShare = pendingShareByObjectId.get(objectId);
  if (pendingShare) clearTimeout(pendingShare.fallbackTimer);
  pendingShareByObjectId.delete(objectId);
  return pendingShare;
}

async function notify(requestBody: unknown) {
  try {
    await postJson("/api/share-notify", requestBody);
  } catch (error) {
    console.error("[share] share-notify failed", error);
  }
}

// STEP 2 — Liveboards, Answers and Collections: fires only when the share succeeded.
appEmbed.on(EmbedEvent.Share, async (payload) => {
  if (payload?.status !== "end" || !payload.data) return;
  const pendingShare = takePendingShare(payload.data.object?.id);
  await notify({
    ...payload.data,
    orgId: currentOrgId,
    permissionsBefore: pendingShare?.permissionsBefore ?? null,
  });
});

// STEP 2 — no Share event came (Models and tables). Build the same payload from the
// intercepted request. We don't know if the share succeeded, so the server reads
// everyone's access after the share (verifyAfterShare) and emails only real changes.
async function notifyWithoutShareEvent(objectId: string) {
  const pendingShare = takePendingShare(objectId);
  if (!pendingShare) return;
  const { objects, permissions } = pendingShare.shareVariables;
  await notify({
    object: { id: objects[0].id, type: objects[0].type },
    actor: { userId: currentUserId },
    // type and name are unknown here; the server works out users and groups
    recipients: permissions.map((permission) => ({
      id: permission.entityId,
      type: "",
      name: "",
      permission: permission.shareMode,
    })),
    orgId: currentOrgId,
    permissionsBefore: pendingShare.permissionsBefore,
    verifyAfterShare: true,
  });
}

appEmbed.render();
