export type Org = { id: number; name: string };

export type TokenScope =
  | { org_scope: "SPECIFIC_ORGS"; org_identifiers: string[] }
  | { org_scope: "ALL_MEMBER_ORGS" };

export type TokenResponse = { token: string; scope: { org_ids?: Org[] } };

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return value;
}

export function getToken(scope: TokenScope): Promise<TokenResponse> {
  return request("/auth/token/full", {}, {
    username: requireEnv("THOUGHTSPOT_USERNAME"),
    password: requireEnv("THOUGHTSPOT_PASSWORD"),
    validity_time_in_sec: 300,
    scope,
  });
}

export function callApi<T>(
  token: string,
  path: string,
  { org, body }: { org?: string; body?: object } = {},
): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (org !== undefined) headers["X-Org-Selector"] = org;
  return request(path, headers, body);
}

async function request<T>(path: string, headers: Record<string, string>, body?: object): Promise<T> {
  const host = requireEnv("THOUGHTSPOT_HOST").replace(/\/+$/, "");
  const response = await fetch(`${host}/api/rest/2.0${path}`, {
    method: body ? "POST" : "GET",
    headers: { Accept: "application/json", "Content-Type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new ApiError(response.status, errorMessage(text) || response.statusText);
  return JSON.parse(text) as T;
}

// The message is a string, or is nested in one or more `debug` fields, sometimes as '["text"]'.
function errorMessage(text: string): string {
  try {
    let message = JSON.parse(text).error.message;
    while (message?.debug) message = message.debug;
    return typeof message === "string" ? message.replace(/^\["|"\]$/g, "") : text;
  } catch {
    return text;
  }
}
