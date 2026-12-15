import express from "express";
import { PORT, THOUGHTSPOT_HOST } from "./constants";
import { sharePrecheck, shareNotify } from "./handlers/share";

const app = express();
app.use(express.json());

// The page reads the ThoughtSpot host from here. It comes from .env.
app.get("/api/config", (req, res) => {
  res.json({ thoughtSpotHost: THOUGHTSPOT_HOST });
});

// STEP 1, before the share is saved: who had what access
app.post("/api/share-precheck", sharePrecheck);

// STEP 2, after the share is saved: send the emails
app.post("/api/share-notify", shareNotify);

// The page runs on Vite (npm run dev), which proxies /api here (vite.config.ts)
app.listen(PORT, () => {
  console.log(`API server listening on http://localhost:${PORT}`);
});
