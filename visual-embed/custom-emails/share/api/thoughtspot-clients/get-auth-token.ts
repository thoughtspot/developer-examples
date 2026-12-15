import { Token } from "@thoughtspot/rest-api-sdk";
import { THOUGHTSPOT_PASSWORD, SECRET_KEY } from "../constants";
import { getThoughtspotBasicClient } from "./basic-client";

// caching the user token, per user and org
const tokenCache: Record<string, Token> = {}

/**
 * Get the cached auth token, here we cache the token based on the username and org
 */
export const getCachedAuthToken = async (username: string, orgId?: number | null) => {
  const cacheKey = `${username}:${orgId ?? ""}`;
  const cacheResponse = tokenCache[cacheKey];
  // if cached token token has 30s remaining, return cached token
  if (
    cacheResponse &&
    cacheResponse.expiration_time_in_millis - Date.now() > 30 * 1000
  ) {
    return cacheResponse.token;
  }

  // fetch new token
  const client = getThoughtspotBasicClient();

  const credentials = SECRET_KEY
    ? { secret_key: SECRET_KEY }
    // for demo lets use the password if secret key is not provided
    : { password: THOUGHTSPOT_PASSWORD };

  const tokenResponse = await client.getFullAccessToken({
    username,
    ...credentials,
    // the org the user is signed in to, so the lookups run in that org
    ...(orgId != null && { org_id: orgId }),
  });

  tokenCache[cacheKey] = tokenResponse

  return tokenResponse.token;
}
