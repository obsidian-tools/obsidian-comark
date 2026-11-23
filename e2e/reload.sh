#!/bin/sh
# Rebuild the plugin and reload it in the test Obsidian instance, then reopen the demo note.
set -e
cd "$(dirname "$0")/.."
node esbuild.config.mjs production >/dev/null
node e2e/cdp.mjs eval '
await app.plugins.disablePlugin("comark");
await app.plugins.enablePlugin("comark");

const leaf = app.workspace.getLeavesOfType("markdown")[0] ?? app.workspace.getLeaf(true);
await leaf.openFile(app.vault.getFileByPath(window.__notePath ?? "Comark demo.md"), { state: { mode: "'"${1:-preview}"'" } });
await new Promise(r => setTimeout(r, 1500));
return "reloaded";'
