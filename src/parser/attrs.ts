/**
 * Comark attribute blocks: `{key="value" key2='v' key3=v bool .class #id :json='{"a":1}'}`.
 *
 * Output mirrors Comark's AST conventions:
 * - `.a .b`        -> { class: "a b" }
 * - `#x`           -> { id: "x" }
 * - `bool`         -> { ":bool": "true" }
 * - `key="v"`      -> { key: "v" }
 * - `:key='json'`  -> { ":key": "json" } (resolved later, see resolveProps)
 */
export type RawAttrs = Record<string, string>;

/**
 * Given `text[start] === "{"`, return the index just past the matching `}`,
 * or -1 if the block is unterminated or contains a newline outside quotes.
 */
export function findAttrsEnd(text: string, start: number): number {
	if (text[start] !== "{") return -1;
	let quote: string | null = null;
	for (let i = start + 1; i < text.length; i++) {
		const c = text[i];
		if (quote) {
			if (c === "\\") {
				i++;
				continue;
			}
			if (c === quote) quote = null;
			continue;
		}
		if (c === '"' || c === "'") quote = c;
		else if (c === "}") return i + 1;
		else if (c === "{" || c === "\n") return -1;
	}
	return -1;
}

const NAME_CHAR = /[^\s{}="'.#]/;

/** Parse the inside of an attribute block (without the braces). Returns null when malformed. */
export function parseAttrs(inner: string): RawAttrs | null {
	const out: RawAttrs = {};
	const classes: string[] = [];
	let i = 0;
	const n = inner.length;
	const readName = (allowDot: boolean): string => {
		const s = i;
		while (i < n && (NAME_CHAR.test(inner[i]) || (allowDot && inner[i] === "."))) i++;
		return inner.slice(s, i);
	};
	while (i < n) {
		const c = inner[i];
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		if (c === ".") {
			i++;
			const name = readName(false);
			if (!name) return null;
			classes.push(name);
			continue;
		}
		if (c === "#") {
			i++;
			const name = readName(false);
			if (!name) return null;
			out.id = name;
			continue;
		}
		const key = readName(true);
		if (!key) return null;
		if (inner[i] !== "=") {
			if (i < n && !/\s/.test(inner[i]) && inner[i] !== "." && inner[i] !== "#") return null;
			out[key.startsWith(":") ? key : `:${key}`] = "true";
			continue;
		}
		i++; // '='
		let value: string;
		const q = inner[i];
		if (q === '"' || q === "'") {
			i++;
			let v = "";
			while (i < n && inner[i] !== q) {
				if (inner[i] === "\\" && i + 1 < n && (inner[i + 1] === q || inner[i + 1] === "\\")) {
					v += inner[i + 1];
					i += 2;
					continue;
				}
				v += inner[i++];
			}
			if (i >= n) return null;
			i++; // closing quote
			value = v;
		} else {
			const s = i;
			while (i < n && !/\s/.test(inner[i])) i++;
			value = inner.slice(s, i);
		}
		if (key === "class") classes.push(...value.split(/\s+/).filter(Boolean));
		else out[key] = value;
	}
	if (classes.length) out.class = classes.join(" ");
	return out;
}

/** Parse `{...}` at `text[start]`. */
export function parseAttrsAt(text: string, start: number): { attrs: RawAttrs; end: number } | null {
	const end = findAttrsEnd(text, start);
	if (end < 0) return null;
	const attrs = parseAttrs(text.slice(start + 1, end - 1));
	return attrs ? { attrs, end } : null;
}
