import {
  ApiException,
  ThoughtSpotRestApi,
  createBearerAuthenticationConfig,
  type GetFullAccessTokenRequest,
  type Org,
} from "@thoughtspot/rest-api-sdk";

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return value;
}

function createClient(scope: GetFullAccessTokenRequest["scope"]) {
  const config = createBearerAuthenticationConfig(requireEnv("THOUGHTSPOT_HOST").replace(/\/+$/, ""), {
    username: requireEnv("THOUGHTSPOT_USERNAME"),
    password: requireEnv("THOUGHTSPOT_PASSWORD"),
    validity_time_in_sec: 300,
    scope,
  });
  return { config, client: new ThoughtSpotRestApi(config) };
}

const label = (org?: Org) => `${org?.name} (${org?.id})`;

async function describeCurrentOrg(client: ThoughtSpotRestApi): Promise<{ org?: Org; summary: string }> {
  const { current_org: org } = await client.getCurrentUserInfo();
  const liveboards = await client.searchMetadata({ metadata: [{ type: "LIVEBOARD" }], record_size: -1 });
  return { org, summary: `current_org = ${label(org)}, Liveboards = ${liveboards.length}` };
}

// The message is a string, or is nested in one or more `debug` fields, sometimes as '["text"]'.
function errorMessage(body: any): string {
  let message = body?.error?.message;
  while (message?.debug) message = message.debug;
  return typeof message === "string" ? message.replace(/^\["|"\]$/g, "") : JSON.stringify(body);
}

async function expectRefusal(codes: number[], call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ApiException && codes.includes(error.code)) {
      return `Refused as expected: ${error.code} ${errorMessage(error.body)}`;
    }
    throw error;
  }
  throw new Error("ThoughtSpot accepted a request that it should refuse.");
}

async function main() {
  const orgs = requireEnv("THOUGHTSPOT_ORGS").split(",").map((org) => org.trim()).filter(Boolean);
  if (orgs.length < 2) throw new Error("THOUGHTSPOT_ORGS needs at least two Orgs, separated by commas.");

  const { config, client } = createClient({ org_scope: "SPECIFIC_ORGS", org_identifiers: orgs });

  console.log("1. Use one token in each Org");
  const coveredIds: (number | undefined)[] = [];
  for (const selected of orgs) {
    config.selectOrgForScopedToken(selected);
    const { org, summary } = await describeCurrentOrg(client);
    if (selected !== org?.name && selected !== String(org?.id)) {
      throw new Error(`Selected ${selected}, but the request ran in ${label(org)}.`);
    }
    coveredIds.push(org?.id);
    console.log(`   ${selected} -> ${summary}`);
  }

  console.log("2. Reset the selection");
  config.resetOrgForScopedToken();
  console.log(`   Default Org -> ${(await describeCurrentOrg(client)).summary}`);

  console.log("3. Select an Org that the token does not cover");
  const allOrgs = createClient({ org_scope: "ALL_MEMBER_ORGS" });
  allOrgs.config.selectOrgForScopedToken("0");
  const clusterOrgs = await allOrgs.client.searchOrgs({});
  const outside = clusterOrgs.find(({ id, status }) => status === "ACTIVE" && !coveredIds.includes(id ?? undefined));
  if (outside) {
    config.selectOrgForScopedToken(String(outside.id));
    console.log(`   ${outside.id} -> ${await expectRefusal([400, 403], client.getCurrentUserInfo())}`);
  } else {
    console.log("   Skipped: the token covers every active Org.");
  }

  console.log("4. Select an Org and also send org_identifiers");
  config.selectOrgForScopedToken(orgs[0]);
  const conflict = client.searchUsers({ org_identifiers: [orgs[0]], record_size: 1 });
  console.log(`   ${await expectRefusal([400], conflict)}`);
}

main().catch((error) => {
  console.error("Failed:", error instanceof ApiException ? `${error.code} ${errorMessage(error.body)}` : error);
  process.exitCode = 1;
});
