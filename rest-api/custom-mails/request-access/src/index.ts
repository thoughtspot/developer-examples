import express from "express";
import path from "path";
import { PORT, THOUGHTSPOT_HOST, LIVEBOARD_ID, ANSWER_ID } from "./constants";
import { requestAccess } from "./handlers/request-access";

const app = express();
app.use(express.json());

// The page that embeds the Liveboard and intercepts Request access
app.get("/", (req, res) => {
  res.sendFile(path.join(import.meta.dirname, "index.html"));
});

// The page reads the ThoughtSpot host and what to embed from here. All come from .env.
app.get("/api/config", (req, res) => {
  res.json({ thoughtSpotHost: THOUGHTSPOT_HOST, liveboardId: LIVEBOARD_ID, answerId: ANSWER_ID });
});

// Called by the page with the variables of the intercepted Request access call
app.post("/api/request-access", requestAccess);

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
