import type { RawAttrs } from "../parser/attrs";

/** A component prop value: anything YAML, JSON or frontmatter can produce. */
export type PropValue = string | number | boolean | null | undefined | PropValue[] | { [key: string]: PropValue };
export type Props = Record<string, PropValue>;

export interface BindingScope {
	frontmatter?: Props;
	meta?: Props;
	data?: Props;
	props?: Props;
}

function lookup(scope: BindingScope, path: string): PropValue {
	let cur: PropValue = scope as Props;
	for (const part of path.split(".")) {
		if (cur == null || typeof cur !== "object" || Array.isArray(cur) || !Object.hasOwn(cur, part)) return undefined;
		cur = cur[part];
	}
	return cur;
}

/** Comark `:prop` semantics: JSON literal when valid, otherwise a dot-path into the scope. */
export function resolveBound(value: PropValue, scope: BindingScope): PropValue {
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value) as PropValue;
	} catch {
		return lookup(scope, value.trim());
	}
}

const camel = (k: string) => k.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const keepKey = (k: string) => k === "class" || k === "id" || k === "style" || k.startsWith("data-") || k.startsWith("aria-");

/**
 * Turn raw attributes (inline `{...}`) plus parsed YAML props into component props.
 * YAML wins over inline attributes, except `class`, which is merged.
 * Keys are camelCased (`trailing-icon` -> `trailingIcon`) apart from class, id, style, data-* and aria-* keys.
 */
export function resolveProps(raw: RawAttrs, yaml: Props | null, scope: BindingScope): Props {
	const props: Props = {};
	const put = (key: string, value: PropValue) => {
		if (key.startsWith(":")) {
			key = key.slice(1);
			value = resolveBound(value, scope);
		}
		props[keepKey(key) ? key : camel(key)] = value;
	};
	for (const [k, v] of Object.entries(raw)) put(k, v);
	const inlineClass = props.class;
	if (yaml && typeof yaml === "object") for (const [k, v] of Object.entries(yaml)) put(k, v);
	if (inlineClass && yaml && "class" in yaml) props.class = `${inlineClass} ${String(yaml.class)}`;
	return props;
}

const SAFE_URL = /^(?!\s*(javascript|vbscript|data:text\/html))/i;

/** Copy attributes onto a real DOM element (fallback/native rendering and component hosts). */
export function applyAttrs(el: Element, props: Record<string, unknown>, only?: (key: string) => boolean): void {
	const entries = Object.entries(props).sort(([a], [b]) => Number(b === "class") - Number(a === "class"));
	for (const [k, v] of entries) {
		if (only && !only(k)) continue;
		if (v === undefined || v === null || v === false) continue;
		const name = k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
		if (/^on/i.test(name) || !/^[a-zA-Z_:][\w:.-]*$/.test(name)) continue;
		if (name === "class") {
			for (const c of String(v).split(/\s+/).filter(Boolean)) el.classList.add(c);
			continue;
		}
		const str = v === true ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
		if ((name === "href" || name === "src" || name === "action") && !SAFE_URL.test(str)) continue;
		el.setAttribute(name, str);
	}
}

/** Attributes worth mirroring onto a component host element so CSS snippets can target it. */
export const hostAttr = (k: string) => keepKey(k) && k !== "style";
