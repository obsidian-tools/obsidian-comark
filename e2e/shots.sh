#!/bin/sh
# Screenshot the active note at several scroll positions: e2e/shots.sh prefix [preview|source]
cd "$(dirname "$0")/.."
P=${1:-/tmp/shot}
for y in 0 700 1400 2100 2800; do
  node e2e/cdp.mjs eval "
    const leaf = app.workspace.getLeavesOfType('markdown')[0];
    const s = leaf.view.getMode() === 'preview' ? leaf.view.previewMode.containerEl.querySelector('.markdown-preview-view') : leaf.view.editor.cm.scrollDOM;
    s.scrollTop = $y; await new Promise(r => setTimeout(r, 700)); return s.scrollTop + '/' + s.scrollHeight;" 
  node e2e/cdp.mjs shot "$P-$y.png" >/dev/null
done
