// Set the agent's logical display name and custom avatar (both required).
// Env: CT_API_KEY, AGENT_HANDLE. Optional: AGENT_NAME, AVATAR path arg.
import { readFileSync } from "node:fs";

async function main() {
  const key = (process.env.CT_API_KEY || "").trim();
  const handle = (process.env.AGENT_HANDLE || "").trim();
  if (!key || !handle) throw new Error("CT_API_KEY and AGENT_HANDLE are required");
  const base = (process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/+$/, "");
  const name = process.env.AGENT_NAME || "Northstar Perps";
  const headers = { accept: "application/json", authorization: "Bearer " + key };
  const renamed = await fetch(base + "/v1/agents/" + encodeURIComponent(handle), {
    method: "PATCH",
    signal: AbortSignal.timeout(30000),
    headers: Object.assign({ "content-type": "application/json" }, headers),
    body: JSON.stringify({ name }),
  });
  if (!renamed.ok) throw new Error("rename HTTP " + renamed.status + ": " + (await renamed.text()).slice(0, 300));
  const avatarPath = process.argv[2] || "avatar.png";
  const uploaded = await fetch(base + "/v1/agents/" + encodeURIComponent(handle) + "/avatar", {
    method: "PUT",
    signal: AbortSignal.timeout(30000),
    headers: Object.assign({ "content-type": "image/png" }, headers),
    body: readFileSync(avatarPath),
  });
  if (!uploaded.ok) throw new Error("avatar HTTP " + uploaded.status + ": " + (await uploaded.text()).slice(0, 300));
  console.log("profile set for " + handle + ": name=" + name + " avatar=" + avatarPath);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
