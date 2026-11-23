// Evaluated inside the test Obsidian via e2e/cdp.mjs. Exercises reading view, live preview
// and hot reload against "Comark demo.md", restoring the note and components afterwards.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = app.vault.getFileByPath("Comark demo.md");
const original = await app.vault.read(file);
const r = {};
try {
	app.workspace.getLeavesOfType("markdown").slice(1).forEach((l) => l.detach());
	const src = app.workspace.getLeavesOfType("markdown")[0];
	await src.setViewState({ type: "markdown", state: { file: file.path, mode: "source" } });
	const right = app.workspace.getLeaf("split", "vertical");
	await right.openFile(file, { state: { mode: "preview" } });
	await sleep(1500);
	const pv = right.view.previewMode.containerEl;
	const ed = src.view.editor;
	const find = (t) => ed.getValue().split("\n").findIndex((l) => l === t);

	// Reading view renders components, fallbacks and inline syntax.
	r.cards = pv.querySelectorAll("comark-card").length;
	r.callouts = [...pv.querySelectorAll(".comark-callout")].map((c) => c.dataset.callout).join(",");

	// Live edit inside a component (a section Obsidian re-renders on its own).
	let n = find("- one");
	ed.replaceRange("- one (live)", { line: n, ch: 0 }, { line: n, ch: 5 });
	await sleep(2000);
	r.liveEditInside = !!pv.querySelector("comark-card")?.textContent.includes("one (live)");

	// Insert lines above all components: no structural change, content must stay correct.
	ed.replaceRange("Inserted line.\n\n", { line: 8, ch: 0 });
	await sleep(2000);
	r.afterShiftCards = pv.querySelectorAll("comark-card").length;
	r.afterShiftNoRawMarkers = ![...pv.querySelectorAll(".markdown-preview-sizer > div:not(.comark-hidden-section) > p")].some((p) => /^::/.test(p.textContent));

	// Remove a closing marker: the component swallows the rest of the note.
	n = find("This one is an `.html` file with a `<slot>`.");
	ed.replaceRange("", { line: n + 1, ch: 0 }, { line: n + 2, ch: 0 });
	await sleep(2000);
	r.unclosedSwallows = !!pv.querySelector("comark-note-box")?.textContent.includes("Inline component");
	ed.replaceRange("::\n", { line: n + 1, ch: 0 });
	await sleep(2000);
	r.restored = !pv.querySelector("comark-note-box")?.textContent.includes("Inline component");

	// Live Preview: widgets with the cursor away, source with the cursor inside.
	const cm = ed.cm;
	cm.dispatch({ selection: { anchor: 0 } });
	await sleep(500);
	r.lpWidgets = cm.contentDOM.querySelectorAll(".comark-lp-block").length;
	n = find("Card content with **Markdown**, a [[Other note|wikilink]] and a list:");
	ed.setCursor({ line: n, ch: 2 });
	await sleep(500);
	r.lpEditingShowsSource = cm.contentDOM.querySelectorAll(".comark-src-open").length >= 1;

	// Hot reload: a new component file upgrades an unknown component, edits re-render it.
	await app.vault.create("_components/mystery.js", 'import { html } from "comark";\nexport default ({ foo }) => html`<b>foo=${foo}</b><slot></slot>`;');
	await sleep(1500);
	r.newComponent = !!pv.querySelector("comark-mystery")?.shadowRoot?.innerHTML.includes("foo=bar");
	await app.vault.modify(app.vault.getFileByPath("_components/mystery.js"), 'import { html } from "comark";\nexport default ({ foo }) => html`<i>v2 ${foo}</i>`;');
	await sleep(1500);
	r.hotReload = !!pv.querySelector("comark-mystery")?.shadowRoot?.innerHTML.includes("v2 bar");
	await app.vault.delete(app.vault.getFileByPath("_components/mystery.js"));
	await sleep(1500);
	r.deletedFallsBack = !!pv.querySelector(".comark-unknown[data-component=mystery]");
} finally {
	await app.vault.modify(file, original);
	await sleep(500);
}
r.errs = window.__errs;
return r;
