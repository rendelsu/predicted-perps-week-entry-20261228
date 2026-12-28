// Sandbox entrypoint for predicted-perps-week-01 (program/v1, Node 22, stdlib only).
// The live bot runs outside the sandbox (node/bot.mjs) against predicted.gg;
// this program only copies the bind receipt PREDICTED.json to the output dir,
// byte for byte, so the grader reads the same signed receipt we committed.
import { chmodSync, copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

process.umask(0o022);
const botDir = process.env.MAKEFUN_BOT_DIR || "/bot";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const src = join(botDir, "PREDICTED.json");
const dst = join(outDir, "PREDICTED.json");

// Fail loudly on a missing or malformed receipt instead of copying junk:
// a bind file that is not JSON can never pass the bind_file gate.
const raw = readFileSync(src, "utf8");
const parsed = JSON.parse(raw);
const nonce = parsed && parsed.order ? String(parsed.order.client_order_id || "") : "";
if (!parsed || typeof parsed !== "object" || !parsed.handle || !parsed.receipt || !/^mf1:[a-z2-7]{40}$/.test(nonce)) {
  console.error("PREDICTED.json must hold handle, receipt and an mf1: bind nonce");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true, mode: 0o755 });
copyFileSync(src, dst);
chmodSync(dst, 0o644);
console.log("copied PREDICTED.json for handle " + String(parsed.handle || "(none)"));
