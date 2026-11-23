// Evaluated in Obsidian: scroll the preview through the whole note so virtualised sections render, then report.
const leaf = app.workspace.getLeavesOfType("markdown")[0];
const scroller = leaf.view.previewMode.containerEl.querySelector(".markdown-preview-view");
for (let y = 0; y < scroller.scrollHeight; y += 400) { scroller.scrollTop = y; await new Promise(r => setTimeout(r, 120)); }
await new Promise(r => setTimeout(r, 500));
const v = leaf.view.previewMode.containerEl;
const hosts = [...v.querySelectorAll(".comark-host")].map(h => `${h.localName}${h.shadowRoot ? " shadow=" + h.shadowRoot.innerHTML.replace(/\s+/g, " ").slice(0, 140) : " NO-SHADOW"}`);
const raw = [...v.querySelectorAll("p, li, h1, h2")].filter(p => /(^|\s):{1,3}[a-z][\w-]*[\[{]|\]\{|\}\s*$/.test(p.textContent)).map(p => p.textContent.slice(0, 80));
scroller.scrollTop = 0;
return { hosts, raw, errs: window.__errs };
