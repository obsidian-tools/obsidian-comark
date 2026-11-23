import { Component, MarkdownRenderer, parseYaml, setIcon, type App } from "obsidian";
import {
	markdownText,
	nonEmptySlots,
	type BlockNode,
	type ComponentNode,
	type ParsedDoc,
} from "../parser/blocks";
import type { RawAttrs } from "../parser/attrs";
import { ensureElement, setHostState, tagFor } from "./element";
import { applyAttrs, hostAttr, resolveProps, type Props } from "./props";
import type { ComponentRegistry } from "./registry";

/** Everything rendering needs to know about the note being rendered. */
export interface RenderEnv {
	app: App;
	registry: ComponentRegistry;
	sourcePath: string;
	frontmatter: Props;
	/** Owner for Obsidian's child renderers (embeds, dataview, ...) inside slot content. */
	owner: Component;
	calloutFallback: boolean;
}

const CALLOUT_ICONS: Record<string, string> = {
	note: "lucide-pencil",
	abstract: "lucide-clipboard-list",
	summary: "lucide-clipboard-list",
	tldr: "lucide-clipboard-list",
	info: "lucide-info",
	todo: "lucide-check-circle-2",
	tip: "lucide-flame",
	hint: "lucide-flame",
	important: "lucide-flame",
	success: "lucide-check",
	check: "lucide-check",
	done: "lucide-check",
	question: "lucide-help-circle",
	help: "lucide-help-circle",
	faq: "lucide-help-circle",
	warning: "lucide-alert-triangle",
	caution: "lucide-alert-triangle",
	attention: "lucide-alert-triangle",
	failure: "lucide-x",
	fail: "lucide-x",
	missing: "lucide-x",
	danger: "lucide-zap",
	error: "lucide-zap",
	bug: "lucide-bug",
	example: "lucide-list",
	quote: "lucide-quote",
	cite: "lucide-quote",
};
/** Comark/Nuxt UI color names used by `::callout{color=...}` / `::alert{type=...}`. */
const COLOR_TO_CALLOUT: Record<string, string> = {
	primary: "note",
	neutral: "note",
	secondary: "abstract",
	info: "info",
	success: "success",
	warning: "warning",
	error: "danger",
	danger: "danger",
};

/** Native elements usable directly as components (`::div{.grid}`, `::details`, ...). */
const NATIVE_TAGS = new Set([
	"div", "section", "article", "aside", "header", "footer", "main", "nav", "figure", "figcaption",
	"details", "summary", "span", "small", "mark", "kbd", "abbr", "sub", "sup", "center",
	"ul", "ol", "table", "blockquote", "pre",
]);
/** Wrappers that fold into a single same-tagged child (Comark's `::ul{attr}` around a list, etc.). */
const FOLD_TAGS = new Set(["ul", "ol", "table", "blockquote", "pre"]);

function docOf(parent: HTMLElement | null): Document {
	return parent?.ownerDocument ?? activeDocument;
}

function yamlProps(node: ComponentNode): Props | null {
	if (!node.yaml) return null;
	try {
		const y = parseYaml(node.yaml) as Props | null;
		return y && typeof y === "object" ? y : null;
	} catch {
		return null;
	}
}

async function renderMarkdownInto(env: RenderEnv, markdown: string, el: HTMLElement): Promise<void> {
	await MarkdownRenderer.render(env.app, markdown, el, env.sourcePath, env.owner);
}

/** Render a slot's children (markdown runs and nested components) into `el`. */
async function renderChildren(env: RenderEnv, doc: ParsedDoc, kids: BlockNode[], indent: number, el: HTMLElement, parentProps: Props): Promise<void> {
	// Merge consecutive markdown runs so lists/paragraphs aren't split by our boundaries.
	let pending: string[] = [];
	const flush = async () => {
		if (!pending.length) return;
		// Keep the wrapper: Obsidian may still be post-processing its children after render() resolves.
		const div = el.createDiv({ cls: "comark-md" });
		const md = pending.join("\n");
		pending = [];
		await renderMarkdownInto(env, md, div);
	};
	for (const k of kids) {
		if (k.type === "markdown") {
			pending.push(markdownText(doc, k, indent));
			continue;
		}
		await flush();
		el.appendChild(renderBlockComponent(env, doc, k, parentProps, docOf(el)));
	}
	await flush();
}

/**
 * Build the DOM for a block component. Returns immediately; slot markdown fills in
 * asynchronously (Obsidian's renderer is async).
 */
export function renderBlockComponent(env: RenderEnv, doc: ParsedDoc, node: ComponentNode, parentProps: Props = {}, ownerDoc: Document = activeDocument): HTMLElement {
	const props = resolveProps(node.attrs, yamlProps(node), { frontmatter: env.frontmatter, props: parentProps });
	const slots = nonEmptySlots(doc, node);
	const name = node.name.toLowerCase();
	const contentIndent = node.indent;

	if (env.registry.has(name)) {
		const win = (ownerDoc.defaultView ?? window) as Window & typeof globalThis;
		ensureElement(win, name);
		const host = ownerDoc.createElement(tagFor(name));
		host.addClass("comark-host", "comark-block");
		applyAttrs(host, props, hostAttr);
		setHostState(host, { name, props, inline: false, sourcePath: env.sourcePath, frontmatter: env.frontmatter });
		for (const [slot, kids] of slots) {
			const wrap = host.createDiv({ cls: "comark-slot" });
			if (slot !== "default") wrap.setAttribute("slot", slot);
			void renderChildren(env, doc, kids, contentIndent, wrap, props);
		}
		return host;
	}

	if (NATIVE_TAGS.has(name)) return renderNative(env, doc, node, name, props, slots, ownerDoc);

	const calloutType = calloutFor(name, props);
	if (env.calloutFallback && calloutType) return renderCallout(env, doc, node, calloutType, props, slots, ownerDoc);

	return renderUnknown(env, doc, node, props, slots, ownerDoc);
}

function calloutFor(name: string, props: Props): string | null {
	if (name in CALLOUT_ICONS) return name;
	if (name === "callout" || name === "alert") {
		const t = String(props.type ?? props.color ?? "note").toLowerCase();
		return COLOR_TO_CALLOUT[t] ?? t;
	}
	return null;
}

function renderNative(env: RenderEnv, doc: ParsedDoc, node: ComponentNode, tag: string, props: Props, slots: Map<string, BlockNode[]>, ownerDoc: Document): HTMLElement {
	const kids = slots.get("default") ?? [];
	if (FOLD_TAGS.has(tag)) {
		// Render the content, then move attributes onto the single same-tag child.
		const wrap = ownerDoc.createElement("div");
		wrap.addClass("comark-fold");
		void renderChildren(env, doc, kids, node.indent, wrap, props).then(() => {
			const only = wrap.children.length === 1 ? wrap.children[0] : null;
			const target = only?.localName === tag ? only : only?.querySelector(`:scope > ${tag}`);
			if (target) applyAttrs(target, props);
			else applyAttrs(wrap, props);
		});
		return wrap;
	}
	const el = ownerDoc.createElement(tag);
	applyAttrs(el, props);
	void renderChildren(env, doc, kids, node.indent, el, props).then(() => {
		// `::details` with a #summary slot.
		const summary = slots.get("summary");
		if (summary && tag === "details") {
			const s = ownerDoc.createElement("summary");
			el.prepend(s);
			void renderChildren(env, doc, summary, node.indent, s, props).then(() => unwrapParagraph(s));
		}
	});
	return el;
}

function renderCallout(env: RenderEnv, doc: ParsedDoc, node: ComponentNode, type: string, props: Props, slots: Map<string, BlockNode[]>, ownerDoc: Document): HTMLElement {
	const el = ownerDoc.createElement("div");
	el.addClass("callout", "comark-callout");
	el.setAttribute("data-callout", type);
	applyAttrs(el, props, (k) => k === "class" || k === "id" || k.startsWith("data-"));
	const titleEl = el.createDiv({ cls: "callout-title" });
	setIcon(titleEl.createDiv({ cls: "callout-icon" }), String(props.icon ?? CALLOUT_ICONS[type] ?? "lucide-pencil").replace(/^i-lucide-/, "lucide-"));
	const inner = titleEl.createDiv({ cls: "callout-title-inner" });
	const titleSlot = slots.get("title");
	if (titleSlot) void renderChildren(env, doc, titleSlot, node.indent, inner, props).then(() => unwrapParagraph(inner));
	else inner.setText(String(props.title ?? type.charAt(0).toUpperCase() + type.slice(1)));
	const content = el.createDiv({ cls: "callout-content" });
	void renderChildren(env, doc, slots.get("default") ?? [], node.indent, content, props);
	return el;
}

function renderUnknown(env: RenderEnv, doc: ParsedDoc, node: ComponentNode, props: Props, slots: Map<string, BlockNode[]>, ownerDoc: Document): HTMLElement {
	const el = ownerDoc.createElement("div");
	el.addClass("comark-unknown");
	el.setAttribute("data-component", node.name);
	applyAttrs(el, props, hostAttr);
	el.createDiv({ cls: "comark-unknown-label", text: `::${node.name}` });
	for (const [slot, kids] of slots) {
		const wrap = el.createDiv({ cls: "comark-unknown-slot" });
		if (slot !== "default") wrap.createDiv({ cls: "comark-unknown-slot-label", text: `#${slot}` });
		void renderChildren(env, doc, kids, node.indent, wrap, props);
	}
	return el;
}

/** For title-like slots: turn `<div.comark-md><p>text</p></div>` into plain inline content. */
function unwrapParagraph(el: HTMLElement): void {
	let only = el.children.length === 1 ? el.firstElementChild : null;
	if (only?.classList.contains("comark-md")) {
		only.replaceWith(...Array.from(only.childNodes));
		only = el.children.length === 1 ? el.firstElementChild : null;
	}
	if (only?.localName === "p") only.replaceWith(...Array.from(only.childNodes));
}

/**
 * Build an inline component (`:name[content]{attrs}`). `content` is already-rendered DOM
 * (Reading view) or Markdown text to render (Live Preview).
 */
export function renderInlineComponent(env: RenderEnv, name: string, attrs: RawAttrs, content: Node[] | string | null, ownerDoc: Document): HTMLElement {
	const props = resolveProps(attrs, null, { frontmatter: env.frontmatter });
	const lower = name.toLowerCase();
	let el: HTMLElement;
	if (env.registry.has(lower)) {
		ensureElement((ownerDoc.defaultView ?? window) as Window & typeof globalThis, lower);
		el = ownerDoc.createElement(tagFor(lower));
		el.addClass("comark-host", "comark-inline");
		el.setAttribute("data-comark-inline", "");
		applyAttrs(el, props, hostAttr);
		setHostState(el, { name: lower, props, inline: true, sourcePath: env.sourcePath, frontmatter: env.frontmatter });
	} else if (NATIVE_TAGS.has(lower)) {
		el = ownerDoc.createElement(lower);
		applyAttrs(el, props);
	} else {
		el = ownerDoc.createElement("span");
		el.addClass("comark-unknown-inline");
		el.setAttribute("data-component", name);
		applyAttrs(el, props, hostAttr);
		if (content === null || (typeof content === "string" && !content.trim())) el.setText(name);
	}
	if (typeof content === "string") {
		if (content) {
			const tmp = ownerDoc.createElement("div");
			void renderMarkdownInto(env, content, tmp).then(() => {
				unwrapParagraph(tmp);
				el.append(...Array.from(tmp.childNodes));
			});
		}
	} else if (content) el.append(...content);
	return el;
}

/** Native-element span: `[text]{attrs}`. */
export function createSpan(ownerDoc: Document, attrs: RawAttrs, frontmatter: Props): HTMLElement {
	const span = ownerDoc.createElement("span");
	applyAttrs(span, resolveProps(attrs, null, { frontmatter }));
	return span;
}
