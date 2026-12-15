<!-- search-meta
tags: [ApiIntercept, interceptUrls, request-access, custom-email, white-label, nodemailer, LiveboardEmbed, rest-api-sdk, TypeScript, Express]
apis: [LiveboardEmbed, EmbedEvent.ApiIntercept, interceptUrls, ThoughtSpotRestApi, searchMetadata, searchUsers, getFullAccessToken]
questions:
  - How do I send my own request access email instead of the ThoughtSpot one?
  - How do I intercept the Request access call in an embedded ThoughtSpot Liveboard?
  - How do I find the owner of a ThoughtSpot object with the REST API SDK?
  - How do I use EmbedEvent.ApiIntercept and interceptUrls?
-->

# Custom request access email

When a user opens an embedded Liveboard they can't see, ThoughtSpot shows a **Request access** button and emails the owner. This example sends that email yourself instead: from your own mail server, with your own branding and wording.

## Limitations

- This example intercepts the internal Prism operation `op=RequestAccessObject` and depends on its request shape. This is not a public, supported contract and may change in any release without notice.
- This is a stopgap until ThoughtSpot sends these emails as webhooks.
- To disable ThoughtSpot's built-in Request access email for users who open ThoughtSpot outside the embed, set this cluster flag:

  ```sh
  tscli --adv service add-javaopt tomcat.tomcat D orion.sendAccessRequestEmailEnabled false
  ```

## How it works

```
User clicks "Request access" in the embedded Liveboard
   │  the ThoughtSpot app is about to call /prism/?op=RequestAccessObject
   ▼
The page holds that call  (interceptUrls + EmbedEvent.ApiIntercept)
   │  POST /api/request-access  { userId, objectId, objectType, accessType, message, orgId }
   ▼
The Express server, signed in as the service user from .env
   1. searchMetadata  → the object and its owner
   2. searchUsers     → the owner's email, and who is asking
   3. sends your branded email to the owner, and returns { emails: [owner's email] }
   ▼
The page answers the held call with those emails (execute: false)
   → ThoughtSpot's request is never sent, so ThoughtSpot sends no email
   → ThoughtSpot's confirmation dialog shows the address that was emailed
```

## Key Usage

The page ([src/main.ts](./src/main.ts)):

```ts
import { LiveboardEmbed, EmbedEvent } from "@thoughtspot/visual-embed-sdk";

const embed = new LiveboardEmbed("#embed", {
  liveboardId,
  // Hold the Request access call, so you can answer it yourself
  interceptUrls: ["/prism/?op=RequestAccessObject"],
});

embed.on(EmbedEvent.ApiIntercept, async (payload, responder) => {
  const { variables } = payload.init.body; // userId, objectId, objectType, accessType, message

  const { emails } = await fetch("/api/request-access", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...variables, orgId }),
  }).then((r) => r.json());

  // Don't send ThoughtSpot's request: answer it, so ThoughtSpot sends no email
  responder({
    data: { execute: false, response: { status: 200, body: { data: { RequestAccessObject: emails } } } },
  });
});
```

The server ([api/handlers/request-access.ts](./api/handlers/request-access.ts)):

```typescript
// The requester can't see the object, so look it up as the service user from .env
const client = getAuthenticatedClient(THOUGHTSPOT_USERNAME, orgId);

const [object] = await client.searchMetadata({ metadata: [{ identifier: objectId, type: "LIVEBOARD" }] });
const [owner] = await client.searchUsers({ user_identifier: object.metadata_header.author });
const [requester] = await client.searchUsers({ user_identifier: userId });

await mailer.sendMail({ from: MAIL_FROM, to: owner.email, subject, html });
res.json({ emails: [owner.email] });
```

## File Structure

```
api/
├── handlers/request-access.ts # Finds the owner and requester, then sends the email
├── thoughtspot-clients/       # Basic and authenticated clients, token cache per user and org
├── email-template.ts          # Your branded email: change colors, logo and wording here
├── constants.ts               # Settings read from .env
└── server.ts                  # Express API: GET /api/config and POST /api/request-access
src/
└── main.ts                    # Embeds the Liveboard or Answer and intercepts Request access
index.html                     # Vite page entry point
```

## Demo

Open in [StackBlitz](https://stackblitz.com/github/thoughtspot/developer-examples/tree/main/visual-embed/custom-emails/request-access?file=src/main.ts)
> First load imports the repo into StackBlitz and can take a moment — if it stalls on "Mounting environment", refresh the page once.

## Documentation

- [EmbedEvent.ApiIntercept](https://developers.thoughtspot.com/docs/Enumeration_EmbedEvent#_apiintercept)
- [Rest Api Reference](https://developers.thoughtspot.com/docs/rest-apiv2-reference)
- [Rest Api Sdk](https://developers.thoughtspot.com/docs/rest-api-sdk)
- [Nodemailer SMTP transport](https://nodemailer.com/smtp/)

## Run locally

```
$ git clone https://github.com/thoughtspot/developer-examples
$ cd developer-examples/visual-embed/custom-emails/request-access
```
```
$ npm i
```

This also installs the Visual Embed SDK and Vite. The page (`src/main.ts`) imports the SDK from npm. `npm run start` starts the Vite dev server and Express API server; Vite proxies `/api` requests to Express, so there is no separate build step. The SDK version is locked in `package-lock.json`; to upgrade, run `npm install @thoughtspot/visual-embed-sdk@latest`.

Copy `.env.example` to `.env` and set:

| Variable | Description |
| --- | --- |
| `THOUGHTSPOT_HOST` | Your ThoughtSpot instance |
| `LIVEBOARD_ID` | The Liveboard to embed at http://localhost:3000 |
| `ANSWER_ID` | The saved Answer to embed at http://localhost:3000/?answer |
| `THOUGHTSPOT_USERNAME` | Service user the server looks objects and users up with. It must be able to see the objects users ask for, and search users in every org |
| `THOUGHTSPOT_PASSWORD` or `SECRET_KEY` | The service user's password, or your cluster's secret key for trusted authentication (recommended in production) |
| `SMTP_URL` | Your mail server, e.g. `smtps://user:password@smtp.example.com:465`. Leave empty to save the email to `email-preview.html` instead |
| `MAIL_FROM`, `BRAND_NAME`, `BRAND_COLOR` | The sender and the branding used in `src/email-template.ts` |

To see the emails without sending real ones, run [Mailpit](https://mailpit.axllent.org/) (`brew install mailpit && mailpit`, inbox at http://localhost:8025). `.env.example` already points `SMTP_URL` at it.

Add `http://localhost:3000` to the CSP and CORS allowlists in ThoughtSpot (**Develop** > **Security Settings**), then start the server:

```
$ npm run start
```

Open http://localhost:3000, sign in to ThoughtSpot as a user who can't see the Liveboard, click **Request access** and send the request. The owner gets your email, and ThoughtSpot's dialog shows their address. To try it with a saved Answer, open http://localhost:3000/?answer instead.

> `EmbedEvent.ApiIntercept` needs ThoughtSpot 10.15.0.cl or later.
>
> The server trusts the `userId` the page sends. In production, check it against your app's own login session.

### Technology labels

- Typescript
- NodeJS
- Express
- Visual Embed SDK
- Nodemailer
