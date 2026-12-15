import { AuthStatus, AuthType, EmbedEvent, LiveboardEmbed, SearchEmbed, init } from "@thoughtspot/visual-embed-sdk";

// THOUGHTSPOT_HOST, LIVEBOARD_ID and ANSWER_ID from .env, served by the Express server
const { thoughtSpotHost: HOST, liveboardId, answerId } = await fetch("/api/config").then((r) => r.json());

// Open http://localhost:3000/?answer to embed the saved Answer instead of the Liveboard
const showAnswer = new URLSearchParams(location.search).has("answer");

// The request the ThoughtSpot app sends when a user clicks "Request access"
const REQUEST_ACCESS_OP = "op=RequestAccessObject";

const authEE = init({
  thoughtSpotHost: HOST,
  authType: AuthType.None,
});

// The server looks up users in this org, so remember the org the user is signed in to
let orgId: number | null = null;
authEE?.on(AuthStatus.SUCCESS, (sessionInfo) => {
  orgId = sessionInfo.currentOrgId;
});

const viewConfig = {
  frameParams: { width: "100%", height: "100%" },
  // Hold the Request access call, so we can send our own email instead of ThoughtSpot's
  interceptUrls: [`/prism/?${REQUEST_ACCESS_OP}`],
  interceptTimeout: 30000,
};
const embed = showAnswer
  ? new SearchEmbed("#embed", { ...viewConfig, answerId })
  : new LiveboardEmbed("#embed", { ...viewConfig, liveboardId });

embed.on(EmbedEvent.ApiIntercept, async (payload, responder) => {
  const interceptedRequest = payload?.data ?? payload; // { input, init, urlType }

  let requestBody = interceptedRequest.init?.body;
  if (typeof requestBody === "string") requestBody = JSON.parse(requestBody);
  const requestAccessVariables = requestBody?.variables;

  // Any other request: let ThoughtSpot send it as usual
  if (!String(interceptedRequest.input).includes(REQUEST_ACCESS_OP) || !requestAccessVariables) {
    return responder?.({ data: { execute: true } });
  }

  // Ask our server to email the owner. It returns the addresses it emailed.
  let emails = [];
  try {
    const r = await fetch("/api/request-access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: requestAccessVariables.userId,
        objectId: requestAccessVariables.objectId,
        objectType: requestAccessVariables.objectType,
        accessType: requestAccessVariables.accessType,
        message: requestAccessVariables.message,
        orgId,
      }),
    });
    emails = (await r.json()).emails || [];
  } catch (e) {
    console.error(e);
  }

  // Don't send ThoughtSpot's request: answer it ourselves, so ThoughtSpot sends no email.
  // Its confirmation dialog lists the addresses our server emailed.
  responder?.({
    data: {
      execute: false,
      response: {
        status: 200,
        body: { data: { RequestAccessObject: emails } },
      },
    },
  });
});

embed.render();
