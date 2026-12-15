import express from "express";
import { PORT, THOUGHTSPOT_HOST, LIVEBOARD_ID, ANSWER_ID } from "./constants";
import { requestAccess } from "./handlers/request-access";

const app = express();
app.use(express.json());

// The page reads the ThoughtSpot host and what to embed from here. All come from .env.
app.get("/api/config", (req, res) => {
  res.json({ thoughtSpotHost: THOUGHTSPOT_HOST, liveboardId: LIVEBOARD_ID, answerId: ANSWER_ID });
});

// Called by the page with the variables of the intercepted Request access call
app.post("/api/request-access", requestAccess);

// The page runs on Vite (npm run dev), which proxies /api here (vite.config.ts)
app.listen(PORT, () => {
  console.log(`API server listening on http://localhost:${PORT}`);
});
