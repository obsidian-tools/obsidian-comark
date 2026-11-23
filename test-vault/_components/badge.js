import { html } from "comark";

/** Inline: :badge[New]{color="green"} or :badge{label="New"} */
export default function Badge({ color = "accent", label = "" }) {
	return html`<span class="badge" style=${`--c: var(--color-${color}, var(--interactive-accent))`}><slot>${label}</slot></span>`;
}

export const styles = `
.badge {
	display: inline-block; padding: 0 0.5em; border-radius: 999px; font-size: 0.8em; font-weight: 600;
	color: var(--c); border: 1px solid var(--c); background: color-mix(in srgb, var(--c) 12%, transparent);
}
`;
