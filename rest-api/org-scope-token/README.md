<!-- search-meta
tags: [Orgs, multi-tenant, REST-API, TypeScript, Node, authentication, X-Org-Selector]
apis: [getFullAccessToken, getCurrentUserInfo, searchMetadata, searchOrgs, searchUsers, REST-API-v2]
questions:
  - How do I use one REST API token in several Orgs?
  - How do I choose the Org for a single REST API request?
  - How do I use the X-Org-Selector header?
  - What is the difference between SPECIFIC_ORGS and ALL_MEMBER_ORGS?
-->

# org-scope-token

Call REST API v2 in several Orgs with one token. You set the Orgs that the token covers when you request it, then choose one Org for each request with the `X-Org-Selector` header.

Org-scope tokens are in Beta from ThoughtSpot 26.10.0.cl and are disabled by default. To enable them, contact ThoughtSpot Support.

## Key usage

```typescript
const { token } = await getToken({
  org_scope: "SPECIFIC_ORGS",
  org_identifiers: ["Org-Finance", "Org-Sales"],
});

await callApi(token, "/auth/session/user", { org: "Org-Finance" });
await callApi(token, "/auth/session/user", { org: "Org-Sales" });
```

`getToken` sends the scope to `POST /api/rest/2.0/auth/token/full`. `callApi` sends `org` as `X-Org-Selector`. Both are in [src/thoughtspot.ts](./src/thoughtspot.ts), and the steps of the demo are in [src/index.ts](./src/index.ts).

- Send `X-Org-Selector` with every request that uses an Org-scope token. The header applies to one request only.
- Set the header to an Org ID or to the exact, case-sensitive Org name.
- To cover every Org that the user can access without listing them, request the token with `{ org_scope: "ALL_MEMBER_ORGS" }`.
- The header does not grant access. If the token does not cover the Org, ThoughtSpot returns 400 or 403, depending on the release. You can keep using the token for the Orgs that it covers.
- Do not send the header together with `org_identifiers` in the request body. ThoughtSpot returns 400.
- For a token that is not an Org-scope token, ThoughtSpot ignores the header.

## Demo

Open in [StackBlitz](https://stackblitz.com/github/thoughtspot/developer-examples/tree/main/rest-api/org-scope-token) to read the code. Run the example locally, because it needs administrator credentials.

## Documentation

- [Org-scope tokens](https://developers.thoughtspot.com/docs/api-authv2#_multiorg_tokens_beta_betabackgroundbeta)
- [Per-request Org selection](https://developers.thoughtspot.com/docs/api-authv2#_perrequest_org_selection)
- [REST API v2 changelog](https://developers.thoughtspot.com/docs/rest-v2-changelog)

## Run locally

You need Node.js 22 or later, and a ThoughtSpot user with cluster administration privileges.

```
$ git clone https://github.com/thoughtspot/developer-examples
$ cd developer-examples/rest-api/org-scope-token
$ cp .env.example .env
```

Set these variables in `.env`:

- `THOUGHTSPOT_HOST`, `THOUGHTSPOT_USERNAME`, and `THOUGHTSPOT_PASSWORD`
- `THOUGHTSPOT_ORGS`, a comma-separated list of at least two Org names or IDs

```
$ npm i
$ npm start
```

The script only reads data. The output looks like this, and the refusals in steps 3 and 4 are expected:

```
1. Get one token for specific Orgs
   Authorized Orgs: Org-Finance (101), Org-Sales (102)
2. Use the same token in each Org
   X-Org-Selector: 101 -> current_org = Org-Finance (101), Liveboards = 12
   X-Org-Selector: 102 -> current_org = Org-Sales (102), Liveboards = 7
3. Select an Org that the token does not cover
   X-Org-Selector: 0 -> Refused as expected: 403 Forbidden: The client does not have access rights to the content.
4. Send X-Org-Selector and org_identifiers together
   Refused as expected: 400 Specify the org in either X-Org-Selector or org_identifiers, not both.
```

If any other request fails, or if ThoughtSpot accepts a request that it should refuse, the script exits with a non-zero code.

The example is a server-side script because only users with cluster administration privileges can request an Org-scope token. Keep the token on your server, and never send it to a browser.

### Technology labels

- Typescript
- Node
