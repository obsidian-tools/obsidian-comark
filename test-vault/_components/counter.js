import { html } from "comark";
import { signal } from "@preact/signals";
import { useMemo } from "preact/hooks";

/** ::counter{start=3 label="Cups of coffee"} ::  (state is not saved to the note) */
export default function Counter({ start = 0, label = "Count" }) {
	const count = useLocalSignal(Number(start));
	return html`
		<div class="counter">
			<button onClick=${() => count.value--}>−</button>
			<span>${label}: <b>${count}</b></span>
			<button onClick=${() => count.value++}>+</button>
		</div>`;
}

function useLocalSignal(v) { return useMemo(() => signal(v), []); }

export const styles = `
.counter { display: inline-flex; gap: 0.6em; align-items: center; padding: 0.3em 0.6em;
	border-radius: var(--radius-m); background: var(--background-secondary); }
button { cursor: pointer; }
`;
