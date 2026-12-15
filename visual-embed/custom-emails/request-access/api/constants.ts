// Server config
// The API server. vite.config.ts proxies /api to this port.
export const PORT = process.env.SERVER_PORT || 4000;

// ThoughtSpot config
export const THOUGHTSPOT_HOST = process.env.THOUGHTSPOT_HOST || '';

// The Liveboard the page embeds
export const LIVEBOARD_ID = process.env.LIVEBOARD_ID || '';

// The saved Answer the page embeds at /?answer
export const ANSWER_ID = process.env.ANSWER_ID || '';

// Cluster Secret key
export const SECRET_KEY = process.env.SECRET_KEY || ''

// Username: the service user the server looks objects and users up with. It comes from .env.
export const THOUGHTSPOT_USERNAME = process.env.THOUGHTSPOT_USERNAME || '';

// Password
export const THOUGHTSPOT_PASSWORD = process.env.THOUGHTSPOT_PASSWORD || '';
