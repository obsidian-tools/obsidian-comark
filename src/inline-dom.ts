import { PLACEHOLDER, scanInline, type InlineMatch } from "./parser/inline";
import { applyAttrs, resolveProps, type Props } from "./runtime/props";
import type { RawAttrs } from "./parser/attrs";

/**
 * Apply inline Comark syntax to already-rendered DOM (Reading view).
 *
 * Obsidian leaves `[text]{.x}`, `:badge[New]{...}` and the `{...}` after `**bold**`
 * as literal text, so we flatten each text container's direct children into a string
 * (child elements become a placeholder character), scan it, and rewrite the DOM with
 * Ranges. Matches are applied last-to-first so earlier offsets stay valid.
 */

export interface InlineHooks {
	isKnown(name: string): boolean;
	frontmatter: Props;
	createInline(name: string, attrs: RawAttrs, content: Node[] | null, doc: Document): HTMLElement;
	createSpan(attrs: RawAttrs, doc: Document): HTMLElement;
}

// Slot content inside component hosts is ordinary Markdown and is processed like any other.
const SKIP = "code, pre, .math, svg, script, style, .frontmatter, .metadata-container";
const BLOCKISH = new Set(["ul", "ol", "div", "p", "blockquote", "table", "pre"]);

interface Piece {
	node: Node;
	start: number;
	end: number;
}

function flatten(parent: Element): { text: string; pieces: Piece[] } {
	let text = "";
	const pieces: Piece[] = [];
	for (const node of Array.from(parent.childNodes)) {
		const start = text.length;
		if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? "";
		else if (node.nodeType === Node.ELEMENT_NODE) text += PLACEHOLDER;
		else continue;
		pieces.push({ node, start, end: text.length });
	}
	return { text, pieces };
}

/** Obsidian turns `#id` after a space into a tag link; inside `{...}` it is an id/attr, so undo that. */
function untagInsideBraces(parent: Element): void {
	let open = false;
	let changed = false;
	for (const node of Array.from(parent.childNodes)) {
		if (node.nodeType === Node.TEXT_NODE) {
			const t = node.textContent ?? "";
			const lo = t.lastIndexOf("{");
			const lc = t.lastIndexOf("}");
			if (lo > lc) open = true;
			else if (lc > lo) open = false;
		} else if (open && node instanceof Element && node.matches("a.tag")) {
			node.replaceWith(node.ownerDocument.createTextNode(node.textContent ?? ""));
			changed = true;
		}
	}
	if (changed) parent.normalize();
}

/**
 * DOM boundary point for a flattened offset. A range start binds to the piece that
 * begins at/after the offset, a range end to the piece that ends at/before it, so
 * ranges never reach into neighbouring nodes. Child indices are resolved lazily, at
 * use time, because earlier edits may have inserted nodes after this point.
 */
function position(parent: Element, pieces: Piece[], offset: number, isStart: boolean): [Node, number] {
	const p = isStart
		? pieces.find((x) => offset >= x.start && offset < x.end)
		: pieces.find((x) => offset > x.start && offset <= x.end);
	if (!p) return [parent, isStart ? parent.childNodes.length : 0];
	if (p.node.nodeType === Node.TEXT_NODE) return [p.node, offset - p.start];
	const idx = Array.prototype.indexOf.call(parent.childNodes, p.node) as number;
	return [parent, isStart ? idx : idx + 1];
}

function rangeOf(parent: Element, pieces: Piece[], from: number, to: number): Range {
	const r = parent.ownerDocument.createRange();
	const [sn, so] = position(parent, pieces, from, true);
	const [en, eo] = position(parent, pieces, to, false);
	r.setStart(sn, so);
	r.setEnd(en, eo);
	return r;
}

function elementBefore(pieces: Piece[], offset: number): Element | null {
	const p = pieces.find((x) => x.end === offset && x.node.nodeType === Node.ELEMENT_NODE);
	return (p?.node as Element) ?? null;
}

/** Where block-level attributes belong for a given text container. */
function blockTarget(parent: Element): Element {
	const up = parent.parentElement;
	if (parent.localName === "p" && up) {
		if (up.localName === "li" && up.firstElementChild === parent) return up;
		if (up.localName === "blockquote" && up.querySelectorAll(":scope > p").length === 1) return up;
	}
	return parent;
}

function applyMatch(parent: Element, pieces: Piece[], m: InlineMatch, hooks: InlineHooks): void {
	const doc = parent.ownerDocument;
	switch (m.kind) {
		case "attrs": {
			const target = elementBefore(pieces, m.from);
			if (!target) return;
			// Obsidian wraps markdown images in a span; attributes go on the image itself.
			const img = target.localName === "img" ? target : target.querySelector(":scope > img");
			applyAttrs(img ?? target, resolveProps(m.attrs, null, { frontmatter: hooks.frontmatter }));
			rangeOf(parent, pieces, m.from, m.to).deleteContents();
			return;
		}
		case "block-attrs": {
			applyAttrs(blockTarget(parent), resolveProps(m.attrs, null, { frontmatter: hooks.frontmatter }));
			rangeOf(parent, pieces, m.from, m.to).deleteContents();
			return;
		}
		case "span": {
			rangeOf(parent, pieces, m.content.to, m.to).deleteContents();
			const content = rangeOf(parent, pieces, m.content.from, m.content.to);
			const span = hooks.createSpan(m.attrs, doc);
			span.append(content.extractContents());
			content.insertNode(span);
			rangeOf(parent, pieces, m.from, m.content.from).deleteContents();
			return;
		}
		case "component": {
			const r = rangeOf(parent, pieces, m.from, m.to);
			let content: Node[] | null = null;
			if (m.content) {
				const inner = rangeOf(parent, pieces, m.content.from, m.content.to).cloneContents();
				content = Array.from(inner.childNodes);
			}
			const el = hooks.createInline(m.name, m.attrs ?? {}, content, doc);
			r.deleteContents();
			r.insertNode(el);
			return;
		}
	}
}

function processContainer(parent: Element, hooks: InlineHooks): void {
	untagInsideBraces(parent);
	const { text, pieces } = flatten(parent);
	if (!/[:{]/.test(text)) return;
	// In list items, block attributes sit before any nested list.
	let scanText = text;
	if (parent.localName === "li") {
		const firstBlock = pieces.find((p) => p.node instanceof Element && BLOCKISH.has(p.node.localName));
		if (firstBlock) scanText = text.slice(0, firstBlock.start).replace(/\s+$/, "");
	}
	const matches = scanInline(scanText, { isKnown: (n) => hooks.isKnown(n) });
	for (let i = matches.length - 1; i >= 0; i--) applyMatch(parent, pieces, matches[i], hooks);
}

/** Process every text container under `root`. Safe to call more than once. */
export function processInline(root: HTMLElement, hooks: InlineHooks): void {
	const containers = new Set<Element>();
	const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const parent = n.parentElement;
		if (!parent || containers.has(parent)) continue;
		if (!/[:{]/.test(n.textContent ?? "")) continue;
		if (parent.closest(SKIP)) continue;
		containers.add(parent);
	}
	for (const c of containers) processContainer(c, hooks);
}
