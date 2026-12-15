// Server config
// The API server. vite.config.ts proxies /api to this port.
export const PORT = process.env.SERVER_PORT || 4000;

// ThoughtSpot config
export const THOUGHTSPOT_HOST = process.env.THOUGHTSPOT_HOST || '';

// Cluster Secret key
export const SECRET_KEY = process.env.SECRET_KEY || ''

// Username: the service user the server reads permissions, groups and users with. It comes from .env.
export const THOUGHTSPOT_USERNAME = process.env.THOUGHTSPOT_USERNAME || '';

// Password
export const THOUGHTSPOT_PASSWORD = process.env.THOUGHTSPOT_PASSWORD || '';
