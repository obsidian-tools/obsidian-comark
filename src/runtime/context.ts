import type { App, TFile } from "obsidian";
import { createContext, h, Fragment } from "preact";
import { useContext } from "preact/hooks";
import htm from "htm";
import type { Props } from "./props";

/** What a component can learn about where it is rendered, via `useComark()`. */
export interface ComarkContextValue {
	app: App;
	/** The custom element hosting this component. */
	host: HTMLElement;
	/** Component name as written in the note (`::card` -> "card"). */
	name: string;
	/** Path of the note being rendered. */
	sourcePath: string;
	file: TFile | null;
	frontmatter: Props;
	/** Names of slots that have content, e.g. `slots.has("footer")`. */
	slots: Set<string>;
	inline: boolean;
}

export const ComarkContext = createContext<ComarkContextValue | null>(null);

export function useComark(): ComarkContextValue {
	const ctx = useContext(ComarkContext);
	if (!ctx) throw new Error("useComark() must be called inside a Comark component");
	return ctx;
}

export const html = htm.bind(h);

/** Tagged template that just returns the CSS string (for editor highlighting in `export const styles = css\`...\``). */
export function css(strings: TemplateStringsArray, ...values: (string | number)[]): string {
	return strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), "");
}

export { h, Fragment };
