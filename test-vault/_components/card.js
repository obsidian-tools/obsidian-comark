import { html, useComark } from "comark";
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
	return html`
		<article class="card ${variant}">
			<header onClick=${() => collapsible && setOpen(!open)} class=${collapsible ? "clickable" : ""}>
				${title && html`<strong>${title}</strong>`}
				<slot name="header"></slot>
				${collapsible && html`<span class="chevron">${open ? "▾" : "▸"}</span>`}
			</header>
			<div class="body" hidden=${!open}><slot></slot></div>
			${slots.has("footer") && html`<footer><slot name="footer"></slot></footer>`}
		</article>
	`;
}
