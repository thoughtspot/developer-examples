import express from "express";
import path from "path";
import { PORT, THOUGHTSPOT_HOST } from "./constants";
import { sharePrecheck, shareNotify } from "./handlers/share";

const app = express();
app.use(express.json());

// The page that embeds ThoughtSpot and hooks into Share
app.get("/", (req, res) => {
  res.sendFile(path.join(import.meta.dirname, "index.html"));
});

// The page reads the ThoughtSpot host from here. It comes from .env.
app.get("/api/config", (req, res) => {
  res.json({ thoughtSpotHost: THOUGHTSPOT_HOST });
});

// STEP 1, before the share is saved: who had what access
app.post("/api/share-precheck", sharePrecheck);

// STEP 2, after the share is saved: send the emails
app.post("/api/share-notify", shareNotify);

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
