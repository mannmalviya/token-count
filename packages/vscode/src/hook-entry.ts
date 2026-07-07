// Standalone Stop-hook script — bundled by esbuild into dist/hook.cjs.
//
// On first activation the extension copies this bundle to
//   ~/.token-count/bin/hook.js
// and registers a Claude Code Stop hook pointing at it. From then on,
// every assistant turn fires:
//   node ~/.token-count/bin/hook.js
// with the JSON payload (session_id, transcript_path, ...) piped on stdin.
//
// IMPORTANT differences from the extension code:
//   - No `vscode` import — this runs in a plain Node process, NOT inside
//     the VSCode extension host. We can only use Node APIs and core.
//   - Must always exit 0. Any non-zero would surface as a hook error to
//     the user mid-session, which would be terrible UX. We catch every
//     possible failure and write to stderr instead.
//
// The runHook function itself lives in @token-count/core. esbuild bundles
// it (along with the transcript parser and storage helpers) into the
// output file, so the on-disk hook.js has zero runtime dependencies
// beyond Node's built-in modules.

import { runHook } from "@token-count/core";

// Read all of stdin into a string. Claude Code closes stdin after writing
// the JSON payload, so the `end` event fires reliably.
function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

async function main() {
  try {
    const raw = await readStdin();
    if (raw.trim().length === 0) {
      // No payload — nothing to do. Sometimes Stop hooks fire without one
      // during shutdown; just no-op.
      return;
    }
    const payload = JSON.parse(raw);
    if (!payload?.session_id || !payload?.transcript_path) {
      console.error("token-count hook: missing session_id or transcript_path");
      return;
    }
    runHook({
      session_id: payload.session_id,
      transcript_path: payload.transcript_path,
    });
  } catch (err) {
    // Last-resort safety net. Never re-throw — non-zero exit would block
    // the user's Claude Code session.
    console.error("token-count hook: unexpected error", err);
  }
}

main();
