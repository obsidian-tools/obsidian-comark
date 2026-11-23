/** Starter components written by the "Create example components" command. */
export const EXAMPLES: Record<string, string> = {
	"card.js": `import { html, useComark } from "comark";
import { useState } from "preact/hooks";

/**
 * ::card{title="My Card" variant="accent"}
 * #header
 * Optional header markdown
 * #default
 * Body **markdown**
 * #footer
 * Optional footer
 * ::
 */
export default function Card({ title, variant = "default", collapsible = false }) {
	const { slots } = useComark();
	const [open, setOpen] = useState(true);
	return html\`
		<article class="card \${variant}">
			<header onClick=\${() => collapsible && setOpen(!open)} class=\${collapsible ? "clickable" : ""}>
				\${title && html\`<strong>\${title}</strong>\`}
				<slot name="header"></slot>
				\${collapsible && html\`<span class="chevron">\${open ? "▾" : "▸"}</span>\`}
			</header>
			<div class="body" hidden=\${!open}><slot></slot></div>
			\${slots.has("footer") && html\`<footer><slot name="footer"></slot></footer>\`}
		</article>
	\`;
}
`,
	"card.css": `/* Obsidian's CSS variables reach inside components, so they follow your theme. */
.card {
	border: 1px solid var(--background-modifier-border);
	border-radius: var(--radius-m);
	background: var(--background-secondary);
	margin: 0.75em 0;
	overflow: hidden;
}
.card.accent { border-color: var(--interactive-accent); }
header { display: flex; gap: 0.5em; align-items: center; padding: 0.5em 0.9em; border-bottom: 1px solid var(--background-modifier-border); }
header:empty { display: none; }
header.clickable { cursor: pointer; }
.chevron { margin-left: auto; color: var(--text-muted); }
.body { padding: 0.25em 0.9em; }
footer { padding: 0.4em 0.9em; font-size: var(--font-smaller); color: var(--text-muted); border-top: 1px solid var(--background-modifier-border); }
`,
	"badge.js": `import { html } from "comark";

/** Inline: :badge[New]{color="green"} or :badge{label="New"} */
export default function Badge({ color = "accent", label = "" }) {
	return html\`<span class="badge" style=\${\`--c: var(--color-\${color}, var(--interactive-accent))\`}><slot>\${label}</slot></span>\`;
}

export const styles = \`
.badge {
	display: inline-block; padding: 0 0.5em; border-radius: 999px; font-size: 0.8em; font-weight: 600;
	color: var(--c); border: 1px solid var(--c); background: color-mix(in srgb, var(--c) 12%, transparent);
}
\`;
`,
	"counter.js": `import { html } from "comark";
import { signal } from "@preact/signals";
import { useMemo } from "preact/hooks";

/** ::counter{start=3 label="Cups of coffee"} ::  (state is not saved to the note) */
export default function Counter({ start = 0, label = "Count" }) {
	const count = useLocalSignal(Number(start));
	return html\`
		<div class="counter">
			<button onClick=\${() => count.value--}>−</button>
			<span>\${label}: <b>\${count}</b></span>
			<button onClick=\${() => count.value++}>+</button>
		</div>\`;
}

function useLocalSignal(v) { return useMemo(() => signal(v), []); }

export const styles = \`
.counter { display: inline-flex; gap: 0.6em; align-items: center; padding: 0.3em 0.6em;
	border-radius: var(--radius-m); background: var(--background-secondary); }
button { cursor: pointer; }
\`;
`,
	"note-box.html": `<!-- HTML template component: ::note-box{title="Heads up"} ... :: -->
<style>
	.box { border-left: 4px solid var(--interactive-accent); padding: 0.4em 1em; background: var(--background-secondary); }
	.title { font-weight: 600; }
</style>
<div class="box">
	<div class="title">{{ title || "Note" }}</div>
	<slot></slot>
</div>
`,
	"_shared.css": `/* Added to every component's shadow root. */
:host { --comark-gap: 0.5em; }
`,
};
