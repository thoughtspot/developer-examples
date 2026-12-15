import { AppEmbed, AuthStatus, AuthType, EmbedEvent, init } from "@thoughtspot/visual-embed-sdk";

type PendingShare = {
  permissionsBefore: Record<string, string> | null;
  cleanupTimer: ReturnType<typeof setTimeout>;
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
const PENDING_SHARE_CLEANUP_MS = 60000;
const SUPPORTED_SHARE_OBJECT_TYPES = new Set([
  "LIVEBOARD",
  "PINBOARD_ANSWER_BOOK",
  "ANSWER",
  "QUESTION_ANSWER_BOOK",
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

// objectId -> permissions before the share, kept until the Share event arrives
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

  // Only process object types that emit EmbedEvent.Share in this example.
  if (!SUPPORTED_SHARE_OBJECT_TYPES.has(shareVariables.objects[0]?.type)) {
    return releaseRequest(responder);
  }

  try {
    const { objectId, permissionsBefore } = await postJson("/api/share-precheck", {
      objects: shareVariables.objects,
      permissions: shareVariables.permissions,
      orgId: currentOrgId,
    });
    if (objectId) {
      clearTimeout(pendingShareByObjectId.get(objectId)?.cleanupTimer);
      pendingShareByObjectId.set(objectId, {
        permissionsBefore,
        cleanupTimer: setTimeout(() => pendingShareByObjectId.delete(objectId), PENDING_SHARE_CLEANUP_MS),
      });
    }
  } catch (error) {
    console.error("[share] precheck failed", error);
  } finally {
    releaseRequest(responder); // always release the real Share request
  }
});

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
  if (!SUPPORTED_SHARE_OBJECT_TYPES.has(sharedObject.type)) return;
  const pendingShare = pendingShareByObjectId.get(sharedObject.id);
  if (pendingShare) clearTimeout(pendingShare.cleanupTimer);
  pendingShareByObjectId.delete(sharedObject.id);
  await notify({
    ...payload.data,
    orgId: currentOrgId,
    permissionsBefore: pendingShare?.permissionsBefore ?? null,
  });
});

appEmbed.render();
