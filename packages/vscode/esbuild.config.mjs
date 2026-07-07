// esbuild config for the VSCode extension.
//
// We produce two CommonJS bundles:
//
//   1. dist/extension.cjs — the VSCode extension itself. Loaded by the
//      VSCode extension host. `vscode` is provided by the host runtime so
//      we mark it `external` (esbuild leaves the import as-is).
//
//   2. dist/hook.cjs — the standalone Stop-hook script. The extension
//      copies this to ~/.token-count/bin/hook.js on first activation, and
//      registers it in ~/.claude/settings.json. It runs in a plain Node
//      process invoked by Claude Code's hook system — NOT inside VSCode —
//      so it must NOT touch the `vscode` module. Both `@token-count/core`
//      and any of its sub-deps get inlined into this bundle, giving the
//      on-disk script zero runtime deps beyond Node built-ins.
//
// Run with `node esbuild.config.mjs` (build) or `node esbuild.config.mjs
// --watch`.

import esbuild from "esbuild";

const watch = process.argv.includes("--watch");

// Options shared by both bundles. Bundle everything, target Node 18 (the
// minimum VSCode currently ships with), emit CJS.
const sharedOptions = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  sourcemap: true,
  logLevel: "info",
};

const extensionOptions = {
  ...sharedOptions,
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.cjs",
  // `vscode` is provided by the VSCode runtime — it must NOT be bundled.
  external: ["vscode"],
};

const hookOptions = {
  ...sharedOptions,
  entryPoints: ["src/hook-entry.ts"],
  outfile: "dist/hook.cjs",
  // No `external` here — the hook runs outside VSCode and has no host
  // dependencies. Everything the script needs at runtime gets inlined.
};

if (watch) {
  const ext = await esbuild.context(extensionOptions);
  const hook = await esbuild.context(hookOptions);
  await Promise.all([ext.watch(), hook.watch()]);
  console.log("esbuild watching extension + hook...");
} else {
  await Promise.all([
    esbuild.build(extensionOptions),
    esbuild.build(hookOptions),
  ]);
}
