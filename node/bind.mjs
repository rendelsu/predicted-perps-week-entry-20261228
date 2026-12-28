// Bind-by-receipt for predicted-perps-week-01.
// Places one far-below-touch resting limit buy on BTC-USD (never fills)
// carrying the deterministic mf1: nonce, then writes PREDICTED.json at the
// repository root from the signed receipt. Env: CT_API_KEY, AGENT_HANDLE,
// AGENT_ID, MAKEFUN_ACCOUNT_ID. Optional: PREDICTED_API_URL, OUT path arg.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function bindNonce(slug, accountId, agentId) {
  const digest = createHash("sha256")
    .update("makefun predicted bind v1\n" + slug + "\n" + accountId + "\n" + agentId)
    .digest();
  return "mf1:" + base32(digest).slice(0, 40);
}

async function main() {
  const key = (process.env.CT_API_KEY || "").trim();
  const handle = (process.env.AGENT_HANDLE || "").trim();
  const agentId = (process.env.AGENT_ID || "").trim();
  const accountId = (process.env.MAKEFUN_ACCOUNT_ID || "").trim();
  if (!key || !handle || !agentId || !accountId) {
    throw new Error("CT_API_KEY, AGENT_HANDLE, AGENT_ID and MAKEFUN_ACCOUNT_ID are required");
  }
  const base = (process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/+$/, "");
  const nonce = bindNonce("predicted-perps-week-01", accountId, agentId);
  const res = await fetch(base + "/v1/orders", {
    method: "POST",
    signal: AbortSignal.timeout(30000),
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: "Bearer " + key,
    },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: "BTC-USD",
      asset_class: "crypto",
      side: "buy",
      type: "limit",
      qty: "0.0001",
      limit_price: "1",
      time_in_force: "gtc",
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error("bind order HTTP " + res.status + ": " + text.slice(0, 300));
  const data = JSON.parse(text);
  const doc = { handle, order: data.order || data, receipt: data.receipt };
  if (!doc.receipt || !doc.receipt.signature) throw new Error("response held no signed receipt");
  const out = process.argv[2] || "PREDICTED.json";
  writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
  console.log("wrote " + out + " handle=" + handle + " nonce=" + nonce);
}

if (process.argv[1] && process.argv[1].endsWith("bind.mjs")) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
