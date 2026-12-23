<!-- search-meta
tags: [Orgs, multi-tenant, REST-API, TypeScript, Node, authentication, X-Org-Selector, rest-api-sdk]
apis: [selectOrgForScopedToken, resetOrgForScopedToken, createBearerAuthenticationConfig, getFullAccessToken, getCurrentUserInfo, searchMetadata, searchOrgs, searchUsers, REST-API-v2]
questions:
  - How do I use one REST API token in several Orgs?
  - How do I choose the Org for REST API calls with the TypeScript SDK?
  - How do I use selectOrgForScopedToken?
  - How do I use the X-Org-Selector header?
  - What is the difference between SPECIFIC_ORGS and ALL_MEMBER_ORGS?
-->

# org-scoped-token

Call REST API v2 in several Orgs with one token, using the ThoughtSpot TypeScript SDK. You set the Orgs that the token covers when you create the client, then select the Org that your calls run in.

Org-scoped tokens are in Beta from ThoughtSpot 26.10.0.cl and are disabled by default. To enable them, contact ThoughtSpot Support.

## Key usage

```typescript
const config = createBearerAuthenticationConfig(host, {
  username,
  password,
  scope: { org_scope: "SPECIFIC_ORGS", org_identifiers: ["Org-Finance", "Org-Sales"] },
});
const client = new ThoughtSpotRestApi(config);

config.selectOrgForScopedToken("Org-Finance");
await client.getCurrentUserInfo(); // runs in Org-Finance

config.selectOrgForScopedToken("Org-Sales");
await client.getCurrentUserInfo(); // runs in Org-Sales

config.resetOrgForScopedToken(); // later calls run in the token's default Org
```

The steps of the demo are in [src/index.ts](./src/index.ts).

- Select an Org by its ID or by its exact, case-sensitive name.
- The selection applies to every later call that uses the same `config`. To call different Orgs at the same time, create one `config` for each Org.
- To cover every Org that the user can access without listing them, use `{ org_scope: "ALL_MEMBER_ORGS" }`. Select an Org before each call instead of relying on the default Org.
- Selecting an Org does not grant access. If the token does not cover the Org, ThoughtSpot returns 400 or 403, depending on the release. You can keep using the token for the Orgs that it covers.
- Do not select an Org and also send `org_identifiers` in the request. ThoughtSpot returns 400.
- If you call the REST API without the SDK, send the Org in the `X-Org-Selector` header of each request. The SDK sends the same header.

## Demo

Open in [StackBlitz](https://stackblitz.com/github/thoughtspot/developer-examples/tree/main/rest-api/org-scoped-token) to read the code. Run the example locally, because it needs administrator credentials.

## Documentation

- [Org-scoped tokens](https://developers.thoughtspot.com/docs/api-authv2#_multiorg_tokens_beta_betabackgroundbeta)
- [Per-request Org selection](https://developers.thoughtspot.com/docs/api-authv2#_perrequest_org_selection)
- [REST API v2 changelog](https://developers.thoughtspot.com/docs/rest-v2-changelog)

## Run locally

You need Node.js 22 or later, and a ThoughtSpot user with cluster administration privileges.

```
$ git clone https://github.com/thoughtspot/developer-examples
$ cd developer-examples/rest-api/org-scoped-token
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
1. Use one token in each Org
   Org-Finance -> current_org = Org-Finance (101), Liveboards = 12
   Org-Sales -> current_org = Org-Sales (102), Liveboards = 7
2. Reset the selection
   Default Org -> current_org = Org-Finance (101), Liveboards = 12
3. Select an Org that the token does not cover
   0 -> Refused as expected: 403 Forbidden: The client does not have access rights to the content.
4. Select an Org and also send org_identifiers
   Refused as expected: 400 Specify the org in either X-Org-Selector or org_identifiers, not both.
```

If any other request fails, or if ThoughtSpot accepts a request that it should refuse, the script exits with a non-zero code.

The example is a server-side script because only users with cluster administration privileges can request an Org-scoped token. Keep the token on your server, and never send it to a browser.

### Technology labels

- Typescript
- Node
