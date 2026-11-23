import { parseAttrsAt, type RawAttrs } from "./attrs";

/**
 * Inline Comark syntax scanner. Works on Markdown source (Live Preview) and on
 * "flattened" rendered DOM text (Reading view), where each child element is
 * represented by a single placeholder character.
 *
 *   :name                     inline component (only when the component is known)
 *   :name[content]{attrs}     inline component with content and/or attributes
 *   [content]{attrs}          span
 *   **x**{attrs} / [a](b){attrs} / `c`{attrs}   attributes on the previous element
 *   paragraph text {attrs}    attributes on the enclosing block (must end the text)
 */

export const PLACEHOLDER = "\uFFFC";

export interface Range {
	from: number;
	to: number;
}

export type InlineMatch =
	| {
			kind: "component";
			from: number;
			to: number;
			name: string;
			/** Range inside `[...]`, exclusive of brackets. */
			content: Range | null;
			attrs: RawAttrs | null;
			/** Start of the `{` when attrs are present. */
			attrsFrom: number | null;
	  }
	| { kind: "span"; from: number; to: number; content: Range; attrs: RawAttrs; attrsFrom: number }
	| { kind: "attrs"; from: number; to: number; attrs: RawAttrs; prev: string }
	| { kind: "block-attrs"; from: number; to: number; attrsFrom: number; attrs: RawAttrs };

export interface ScanOptions {
	/** Whether a standalone `:name` (no brackets/braces) refers to an existing component. */
	isKnown?: (name: string) => boolean;
	/** Source mode honours backslash escapes and skips `[[wikilinks]]`. */
	source?: boolean;
}

const NAME = /[A-Za-z][\w-]*/y;
const COMPONENT_PREV = /[\s(\uFFFC]/;
const ATTRS_PREV = /[\uFFFC*_`)=~>]/;

function matchBracket(text: string, open: number, source: boolean): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const c = text[i];
		if (source && c === "\\") {
			i++;
			continue;
		}
		if (c === "\n") return -1;
		if (c === "[") depth++;
		else if (c === "]" && --depth === 0) return i;
	}
	return -1;
}

export function scanInline(text: string, opts: ScanOptions = {}): InlineMatch[] {
	const out: InlineMatch[] = [];
	const source = !!opts.source;
	let i = 0;
	while (i < text.length) {
		const c = text[i];

		if (source && c === "\\") {
			i += 2;
			continue;
		}
		if (source && c === "[" && text[i + 1] === "[") {
			const end = text.indexOf("]]", i + 2);
			i = end < 0 ? i + 2 : end + 2;
			continue;
		}
		if (c === "{" && text[i + 1] === "{") {
			const end = text.indexOf("}}", i + 2);
			i = end < 0 ? i + 2 : end + 2;
			continue;
		}

		if (c === ":" && (i === 0 || COMPONENT_PREV.test(text[i - 1]))) {
			const m = matchInlineComponent(text, i, opts, source);
			if (m) {
				out.push(m);
				i = m.to;
				continue;
			}
		}

		if (c === "[" && text[i - 1] !== "!") {
			const close = matchBracket(text, i, source);
			if (close > 0 && text[close + 1] === "{") {
				const a = parseAttrsAt(text, close + 1);
				if (a) {
					out.push({
						kind: "span",
						from: i,
						to: a.end,
						content: { from: i + 1, to: close },
						attrs: a.attrs,
						attrsFrom: close + 1,
					});
					i = a.end;
					continue;
				}
			}
		}

		if (c === "{") {
			const a = parseAttrsAt(text, i);
			if (a) {
				const prev = text[i - 1] ?? "";
				if (prev && ATTRS_PREV.test(prev)) {
					out.push({ kind: "attrs", from: i, to: a.end, attrs: a.attrs, prev });
					i = a.end;
					continue;
				}
				if ((prev === "" || /[ \t]/.test(prev)) && /^\s*$/.test(text.slice(a.end))) {
					let from = i;
					while (from > 0 && /[ \t]/.test(text[from - 1])) from--;
					out.push({ kind: "block-attrs", from, to: a.end, attrsFrom: i, attrs: a.attrs });
					i = a.end;
					continue;
				}
			}
		}
		i++;
	}
	return out;
}

function matchInlineComponent(
	text: string,
	at: number,
	opts: ScanOptions,
	source: boolean,
): InlineMatch | null {
	NAME.lastIndex = at + 1;
	const nm = NAME.exec(text);
	if (!nm) return null;
	const name = nm[0];
	let j = at + 1 + name.length;
	let content: Range | null = null;
	let attrs: RawAttrs | null = null;
	let attrsFrom: number | null = null;

	if (text[j] === "[") {
		const close = matchBracket(text, j, source);
		if (close > 0) {
			content = { from: j + 1, to: close };
			j = close + 1;
		}
	}
	if (text[j] === "{") {
		const a = parseAttrsAt(text, j);
		if (a) {
			attrs = a.attrs;
			attrsFrom = j;
			j = a.end;
		}
	}
	if (!content && !attrs) {
		const next = text[j];
		if (next === ":" || next === "[" || !opts.isKnown?.(name)) return null;
	}
	return { kind: "component", from: at, to: j, name, content, attrs, attrsFrom };
}
