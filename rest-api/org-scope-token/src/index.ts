import { ApiError, callApi, getToken, requireEnv, type Org } from "./thoughtspot.js";

const label = (org: Org) => `${org.name} (${org.id})`;

async function describeOrg(token: string, org: Org): Promise<string> {
  const selected = { org: String(org.id) };
  const [user, liveboards] = await Promise.all([
    callApi<{ current_org: Org }>(token, "/auth/session/user", selected),
    callApi<unknown[]>(token, "/metadata/search", {
      ...selected,
      body: { metadata: [{ type: "LIVEBOARD" }], record_size: -1 },
    }),
  ]);
  if (user.current_org.id !== org.id) {
    throw new Error(`Selected ${label(org)}, but the request ran in ${label(user.current_org)}.`);
  }
  return `current_org = ${label(user.current_org)}, Liveboards = ${liveboards.length}`;
}

async function expectRefusal(statuses: number[], call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ApiError && statuses.includes(error.status)) {
      return `Refused as expected: ${error.status} ${error.message}`;
    }
    throw error;
  }
  throw new Error("ThoughtSpot accepted a request that it should refuse.");
}

async function main() {
  const orgIdentifiers = requireEnv("THOUGHTSPOT_ORGS").split(",").map((org) => org.trim()).filter(Boolean);
  if (orgIdentifiers.length < 2) throw new Error("THOUGHTSPOT_ORGS needs at least two Orgs, separated by commas.");

  console.log("1. Get one token for specific Orgs");
  const { token, scope } = await getToken({ org_scope: "SPECIFIC_ORGS", org_identifiers: orgIdentifiers });
  const orgs = scope.org_ids;
  if (!orgs?.length) throw new Error("The token response has no scope.org_ids. Check that Org-scope tokens are enabled.");
  console.log(`   Authorized Orgs: ${orgs.map(label).join(", ")}`);

  console.log("2. Use the same token in each Org");
  const summaries = await Promise.all(orgs.map((org) => describeOrg(token, org)));
  orgs.forEach((org, i) => console.log(`   X-Org-Selector: ${org.id} -> ${summaries[i]}`));

  console.log("3. Select an Org that the token does not cover");
  const allOrgs = await getToken({ org_scope: "ALL_MEMBER_ORGS" });
  const clusterOrgs = await callApi<(Org & { status: string })[]>(allOrgs.token, "/orgs/search", { org: "0", body: {} });
  const outside = clusterOrgs.find(({ id, status }) => status === "ACTIVE" && !orgs.some((org) => org.id === id));
  if (outside) {
    const call = callApi(token, "/auth/session/user", { org: String(outside.id) });
    console.log(`   X-Org-Selector: ${outside.id} -> ${await expectRefusal([400, 403], call)}`);
  } else {
    console.log("   Skipped: the token covers every active Org.");
  }

  console.log("4. Send X-Org-Selector and org_identifiers together");
  const org = String(orgs[0].id);
  const conflict = callApi(token, "/users/search", { org, body: { org_identifiers: [org], record_size: 1 } });
  console.log(`   ${await expectRefusal([400], conflict)}`);
}

main().catch((error: Error) => {
  console.error(`Failed: ${error instanceof ApiError ? `${error.status} ` : ""}${error.message}`, error.cause ?? "");
  process.exitCode = 1;
});
