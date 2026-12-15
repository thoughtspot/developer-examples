<!-- search-meta
tags: [ApiIntercept, interceptUrls, EmbedEvent.Share, share, custom-email, white-label, nodemailer, AppEmbed, rest-api-sdk, TypeScript, Express]
apis: [AppEmbed, EmbedEvent.ApiIntercept, EmbedEvent.Share, interceptUrls, ThoughtSpotRestApi, fetchPermissionsOnMetadata, searchUserGroups, searchUsers, searchMetadata]
questions:
  - How do I send my own email when a user shares a ThoughtSpot object?
  - How do I tell who gained or lost access when an object is shared in embedded ThoughtSpot?
  - How do I send an access revoked email when sharing is removed?
  - How do I use EmbedEvent.Share and ApiIntercept together?
-->

# Custom share emails

When a user shares Liveboards, Answers or Collections in embedded ThoughtSpot, this example sends the emails yourself: from your own mail server, with your own branding and wording. Each recipient gets one **"shared with you"** email listing all objects whose access changed, and one **"access revoked"** email listing any objects whose access was removed.

## Limitations

- This example intercepts the internal Prism operation `op=Share` and depends on its request shape. This is not a public, supported contract and may change in any release without notice.
- This is a stopgap until ThoughtSpot sends these emails as webhooks.

## How it works

```
User clicks Share and saves
   │  the ThoughtSpot app is about to call /prism/?op=Share
   ▼
STEP 1 — the page holds that call  (interceptUrls + EmbedEvent.ApiIntercept)
   │  POST /api/share-precheck  { objects, permissions, orgId }
   │  the server reads who had what access BEFORE the share for every object
   ▼
The page releases the call unchanged (execute: true) → ThoughtSpot saves the share
   ▼
STEP 2 — EmbedEvent.Share "end"
   │  the page sends one /api/share-notify request with one entry per object
   │  the server checks each object's before-share permissions, expands groups,
   │  and groups each recipient's changed objects into an email table
   ▼
"shared with you" / "access revoked" emails in their inbox
```

The Share call still goes to ThoughtSpot: the page only holds it long enough to read the permissions before the share is saved.

The intercepted Share request contains one recipient-permission list for all its objects. When the Share operation succeeds, this example uses that event's actor and recipients for each object, along with that object's own before-share permissions. This relies on the internal Prism operation behaving as one successful action for the full object list.

The Prism request names Liveboards and Answers `PINBOARD_ANSWER_BOOK` and `QUESTION_ANSWER_BOOK`; `EmbedEvent.Share` names them `LIVEBOARD` and `ANSWER`. Collections use `FOLDER` in both.

For a share action containing multiple objects, each recipient's email includes a table with the object type, name and access level for every changed object. Revoked objects are listed in a separate email.

Who gets an email:

| Access before → after | Email |
| --- | --- |
| Same as before | None |
| New, upgraded or downgraded | "Shared with you", saying whether they can view or edit |
| Removed (`NO_ACCESS`) | "Access revoked", unless they still have access another way, such as through a group |

Groups are expanded to their users, including nested groups. The sharer never gets an email.

## ThoughtSpot API calls per share

Each share makes several REST API calls from your server, and some of them repeat once per user or group. Every call uses the service user's token, which is fetched once and reused until it is about to expire.

| API | When | How many times per share |
| --- | --- | --- |
| `POST /api/rest/2.0/security/metadata/fetch-permissions` | Step 1: access before the share | 1 per object |
| `POST /api/rest/2.0/security/metadata/fetch-permissions` | Step 2: check that revoked users really lost access | 1 per object if anyone lost access |
| `POST /api/rest/2.0/groups/search` | Step 2: members of each group whose access changed | **1 per group, plus 1 per sub-group** |
| `POST /api/rest/2.0/users/search` | Step 2: email and name of each user who gets an email, plus the sharer | **1 per user** |
| `POST /api/rest/2.0/metadata/search` | Step 2: the object's name | 1 |
| `POST /api/rest/2.0/auth/token/full` | Service user token | 1 when there is no cached token or it is about to expire |

These counts apply per object. Sharing with one group of 200 users makes over 200 `users/search` calls at once for each object. ThoughtSpot rate-limits REST API calls, so large shares, or many shares at the same time, can get `429 Too Many Requests` errors. When a lookup fails, that person gets no email. The share itself still succeeds, because it's saved by ThoughtSpot, not by this server.

For production, spread out the calls:

- Call `users/search` in batches, for example 10 users at a time, and wait for each batch to finish before starting the next. It takes one `user_identifier`, so each user still needs their own call; batching just keeps them from all firing at once.
- Cache users, groups and object names for a few minutes.
- Send emails from a queue that retries `429` errors with a backoff.

## Key Usage

The page ([src/main.ts](./src/main.ts)) sends one notification entry per object in the successful Share action. For example, sharing two Answers produces a request shaped like:

```json
{
  "orgId": 1,
  "shares": [
    {
      "object": { "id": "answer-1", "type": "ANSWER" },
      "actor": { "userId": "sharer-id", "userName": "Alex" },
      "recipients": [{ "id": "recipient-id", "type": "USER", "permission": "READ_ONLY" }],
      "permissionsBefore": { "recipient-id": "NO_ACCESS" }
    },
    {
      "object": { "id": "answer-2", "type": "ANSWER" },
      "actor": { "userId": "sharer-id", "userName": "Alex" },
      "recipients": [{ "id": "recipient-id", "type": "USER", "permission": "READ_ONLY" }],
      "permissionsBefore": { "recipient-id": "READ_ONLY" }
    }
  ]
}
```

The server ([api/handlers/share.ts](./api/handlers/share.ts)) processes each entry and groups the changed objects by recipient before building the email table.

The server ([api/thoughtspot-api.ts](./api/thoughtspot-api.ts)):

```typescript
// Who has access right now, from any source (directly or through a group)
const response = await client.fetchPermissionsOnMetadata({
  metadata: [{ identifier: objectId, type: "LIVEBOARD" }],
  principals: principalIds.map((identifier) => ({ identifier })),
  permission_type: "EFFECTIVE",
});

// A group recipient becomes its users
const [group] = await client.searchUserGroups({ group_identifier: groupId, include_users: true });
```

## File Structure

```
api/
├── handlers/share.ts           # POST /api/share-precheck and POST /api/share-notify
├── share-rules.ts              # Decides who gets which email. No HTTP here, only the rules
├── thoughtspot-api.ts          # ThoughtSpot REST API calls
├── thoughtspot-clients/        # Basic and authenticated clients, token cache per user and org
├── email-template.ts           # Your branded emails: change colors, logo and wording here
├── constants.ts                # Settings read from .env
└── server.ts                   # Express API: GET /api/config and the two share endpoints
src/
└── main.ts                     # Embeds ThoughtSpot and hooks into Share (steps 1 and 2)
index.html                      # Vite page entry point
```

## Demo

Open in [StackBlitz](https://stackblitz.com/github/thoughtspot/developer-examples/tree/main/visual-embed/custom-emails/share?file=src/main.ts)
> First load imports the repo into StackBlitz and can take a moment — if it stalls on "Mounting environment", refresh the page once.

## Documentation

- [EmbedEvent.Share and EmbedEvent.ApiIntercept](https://developers.thoughtspot.com/docs/Enumeration_EmbedEvent)
- [Rest Api Reference](https://developers.thoughtspot.com/docs/rest-apiv2-reference)
- [Rest Api Sdk](https://developers.thoughtspot.com/docs/rest-api-sdk)
- [Nodemailer SMTP transport](https://nodemailer.com/smtp/)

## Run locally

```
$ git clone https://github.com/thoughtspot/developer-examples
$ cd developer-examples/visual-embed/custom-emails/share
```
```
$ npm i
```

This also installs the Visual Embed SDK and Vite. The page (`src/main.ts`) imports the SDK from npm. `npm run start` starts the Vite dev server and Express API server; Vite proxies `/api` requests to Express, so there is no separate build step. The SDK version is locked in `package-lock.json`; to upgrade, run `npm install @thoughtspot/visual-embed-sdk@latest`.

Copy `.env.example` to `.env` and set:

| Variable | Description |
| --- | --- |
| `THOUGHTSPOT_HOST` | Your ThoughtSpot instance |
| `THOUGHTSPOT_USERNAME` | Service user the server reads permissions, groups and users with. Use an admin, so it can see every object, group member and email in every org |
| `THOUGHTSPOT_PASSWORD` or `SECRET_KEY` | The service user's password, or your cluster's secret key for trusted authentication (recommended in production) |
| `SMTP_URL` | Your mail server, e.g. `smtps://user:password@smtp.example.com:465`. Leave empty to save the email to `email-preview.html` instead |
| `MAIL_FROM`, `BRAND_NAME`, `BRAND_COLOR` | The sender and the branding used in `src/email-template.ts` |

To see the emails without sending real ones, run [Mailpit](https://mailpit.axllent.org/) (`brew install mailpit && mailpit`, inbox at http://localhost:8025). `.env.example` already points `SMTP_URL` at it.

Turn off ThoughtSpot's own share emails, so recipients get only yours and not two emails per share. A cluster administrator sets this flag:

```
$ tscli --adv service add-javaopt tomcat.tomcat D orion.enableNotificationOnShare false
```

Add `http://localhost:3000` to the CSP and CORS allowlists in ThoughtSpot (**Develop** > **Security Settings**), then start the server:

```
$ npm run start
```

Open http://localhost:3000 in a browser signed in to ThoughtSpot, open a Liveboard, Answer or Collection, and share it with a user or group. Each person whose access changed gets your email in Mailpit. Remove someone's access to see the "access revoked" email.

> `EmbedEvent.ApiIntercept` needs ThoughtSpot 10.15.0.cl or later.
>
> The server trusts what the page sends. In production, check the sharer against your app's own login session.

### Technology labels

- Typescript
- NodeJS
- Express
- Visual Embed SDK
- Nodemailer
