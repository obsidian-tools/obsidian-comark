import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { Component, editorInfoField, editorLivePreviewField, setIcon } from "obsidian";
import { matchCloser, matchOpener, matchSlot, parseBlocks, type ComponentNode, type ParsedDoc } from "../parser/blocks";
import { scanInline, type InlineMatch } from "../parser/inline";
import { renderBlockComponent, renderInlineComponent, type RenderEnv } from "../runtime/render";
import { resolveProps, type Props } from "../runtime/props";
import type { RawAttrs } from "../parser/attrs";

/**
 * Live Preview / Source mode.
 *
 * - Block components are replaced by a rendered widget while the cursor is outside them
 *   (Live Preview only). With the cursor inside, the source shows with marker highlighting.
 * - Inline syntax (`:badge[x]{}`, `[span]{}`, `**b**{.x}`, trailing `{...}`) is rendered
 *   or hidden away from the cursor, and highlighted next to it.
 */

export interface EditorHost {
	isKnown(name: string): boolean;
	makeEnv(sourcePath: string, owner: Component): RenderEnv;
	frontmatterFor(sourcePath: string): Props;
	enabled(): boolean;
	/** Bumped when component files change, so widgets re-render. */
	generation(): number;
}

/** Dispatch to force widgets/decorations to rebuild (component files changed). */
export const refreshEffect = StateEffect.define<null>();

function sourcePathOf(state: EditorState): string {
	return state.field(editorInfoField, false)?.file?.path ?? "";
}

function isLivePreview(state: EditorState): boolean {
	return state.field(editorLivePreviewField, false) ?? false;
}

function selectionTouches(state: EditorState, from: number, to: number): boolean {
	return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

// ---------------------------------------------------------------------------------------
// Block components
// ---------------------------------------------------------------------------------------

class BlockWidget extends WidgetType {
	private owner: Component | null = null;

	constructor(
		private host: EditorHost,
		private doc: ParsedDoc,
		private node: ComponentNode,
		private source: string,
		private sourcePath: string,
		private gen: number,
	) {
		super();
	}

	override eq(other: BlockWidget): boolean {
		return other.source === this.source && other.sourcePath === this.sourcePath && other.gen === this.gen;
	}

	override toDOM(view: EditorView): HTMLElement {
		const wrap = view.dom.ownerDocument.createElement("div");
		wrap.addClass("comark-lp-block", "markdown-rendered", "cm-embed-block");
		this.owner = new Component();
		this.owner.load();
		const env = this.host.makeEnv(this.sourcePath, this.owner);
		wrap.appendChild(renderBlockComponent(env, this.doc, this.node, {}, wrap.ownerDocument));

		const edit = wrap.createDiv({ cls: "edit-block-button comark-edit-button", attr: { "aria-label": "Edit component" } });
		setIcon(edit, "code-2");
		edit.addEventListener("mousedown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const pos = view.posAtDOM(wrap);
			view.dispatch({ selection: { anchor: pos } });
			view.focus();
		});
		return wrap;
	}

	override destroy(): void {
		this.owner?.unload();
		this.owner = null;
	}

	override ignoreEvent(): boolean {
		// Let the component handle its own clicks, inputs, etc.
		return true;
	}

	override get estimatedHeight(): number {
		return Math.max(40, (this.node.endLine - this.node.startLine + 1) * 20);
	}
}

const BLOCK_MARKER = /^[ \t]*:{2,}[A-Za-z]/m;

interface BlockFieldValue {
	doc: ParsedDoc;
	decorations: DecorationSet;
}

function lineDeco(cls: string) {
	return Decoration.line({ class: cls });
}

function collectMarkerLines(doc: ParsedDoc, node: ComponentNode, out: Map<number, string>, depth: number): void {
	out.set(node.startLine, `comark-src comark-src-open comark-depth-${depth}`);
	for (let l = node.startLine + 1; l <= node.endLine; l++) if (!out.has(l)) out.set(l, `comark-src comark-depth-${depth}`);
	if (node.closed) out.set(node.endLine, `comark-src comark-src-close comark-depth-${depth}`);
	for (const slot of node.slots) {
		if (slot.markerLine !== null) out.set(slot.markerLine, `comark-src comark-src-slot comark-depth-${depth}`);
		for (const k of slot.children) if (k.type === "component") collectMarkerLines(doc, k, out, depth + 1);
	}
}

function buildBlockDecorations(state: EditorState, doc: ParsedDoc, host: EditorHost): DecorationSet {
	const ranges: Range<Decoration>[] = [];
	const live = isLivePreview(state) && host.enabled();
	const sourcePath = sourcePathOf(state);
	const gen = host.generation();
	for (const node of doc.nodes) {
		if (node.type !== "component") continue;
		const from = state.doc.line(node.startLine + 1).from;
		const to = state.doc.line(node.endLine + 1).to;
		if (live && !selectionTouches(state, from, to)) {
			const source = state.doc.sliceString(from, to);
			ranges.push(
				Decoration.replace({
					widget: new BlockWidget(host, doc, node, source, sourcePath, gen),
					block: true,
				}).range(from, to),
			);
			continue;
		}
		const lines = new Map<number, string>();
		collectMarkerLines(doc, node, lines, 0);
		for (const [l, cls] of [...lines].sort((a, b) => a[0] - b[0])) {
			ranges.push(lineDeco(cls).range(state.doc.line(l + 1).from));
		}
	}
	return Decoration.set(ranges, true);
}

export function blockField(host: EditorHost): StateField<BlockFieldValue> {
	/** Only re-parse when the text changed; selection moves just rebuild decorations. */
	const make = (state: EditorState, prev?: BlockFieldValue): BlockFieldValue => {
		let doc = prev?.doc;
		if (!doc) {
			const text = state.doc.toString();
			doc = BLOCK_MARKER.test(text) ? parseBlocks(text) : { lines: [], nodes: [], bodyStart: 0 };
		}
		const decorations = doc.nodes.length ? buildBlockDecorations(state, doc, host) : Decoration.none;
		return { doc, decorations };
	};
	return StateField.define<BlockFieldValue>({
		create: (state) => make(state),
		update(value, tr) {
			const refresh = tr.effects.some((e) => e.is(refreshEffect));
			const modeChanged = isLivePreview(tr.startState) !== isLivePreview(tr.state);
			if (tr.docChanged) return make(tr.state);
			if (!tr.selection && !refresh && !modeChanged) return value;
			return make(tr.state, value);
		},
		provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
	});
}

// ---------------------------------------------------------------------------------------
// Inline syntax
// ---------------------------------------------------------------------------------------

class InlineWidget extends WidgetType {
	private owner: Component | null = null;
	constructor(
		private host: EditorHost,
		private name: string,
		private attrs: RawAttrs,
		private content: string | null,
		private sourcePath: string,
		private gen: number,
		private raw: string,
	) {
		super();
	}
	override eq(o: InlineWidget): boolean {
		return o.raw === this.raw && o.sourcePath === this.sourcePath && o.gen === this.gen;
	}
	override toDOM(view: EditorView): HTMLElement {
		this.owner = new Component();
		this.owner.load();
		const env = this.host.makeEnv(this.sourcePath, this.owner);
		const el = renderInlineComponent(env, this.name, this.attrs, this.content, view.dom.ownerDocument);
		el.addClass("comark-lp-inline");
		return el;
	}
	override destroy(): void {
		this.owner?.unload();
	}
	override ignoreEvent(): boolean {
		return true;
	}
}

const hide = Decoration.replace({});
const mark = (cls: string) => Decoration.mark({ class: cls });

/** Mark decoration carrying the user's attributes (class/id/style/data-*). */
function attrMark(attrs: RawAttrs, frontmatter: Props, extraClass: string): Decoration {
	const props = resolveProps(attrs, null, { frontmatter });
	const attributes: Record<string, string> = {};
	let cls = extraClass;
	for (const [k, v] of Object.entries(props)) {
		if (v === undefined || v === null || v === false) continue;
		if (/^on/i.test(k)) continue;
		if (k === "class") cls += ` ${String(v)}`;
		else if (k === "id" || k === "style" || k === "title" || k.startsWith("data-") || k.startsWith("aria-")) attributes[k] = String(v);
	}
	return Decoration.mark({ class: cls, attributes });
}

const BLOCK_LINE_NODES = /codeblock|frontmatter|math|comment|html/i;
const INLINE_SKIP = /code|math|comment|url|link-url/i;

/** Find the start of the Markdown construct that ends right before `{` at `end` (exclusive). */
function constructStart(line: string, end: number, prev: string): number | null {
	const before = line.slice(0, end);
	if (prev === ")") {
		const m = /!?\[[^\]]*\]\([^)]*\)$/.exec(before);
		return m ? m.index : null;
	}
	for (const d of ["**", "__", "~~", "==", "*", "_", "`"]) {
		if (!before.endsWith(d)) continue;
		const open = before.lastIndexOf(d, before.length - d.length - 1);
		if (open >= 0 && open + d.length < before.length - d.length) return open;
	}
	return null;
}

/**
 * The editor's Markdown parser treats the `_` in `{target="_blank"}` as opening emphasis that
 * runs to the end of the line. Reading view is unaffected; in the editor we detect an emphasis
 * marker starting inside an attribute block and cancel the italics/bold after it.
 */
function opensEmphasis(tree: ReturnType<typeof syntaxTree>, from: number, to: number): boolean {
	let found = false;
	tree.iterate({
		from,
		to,
		enter: (n) => {
			if (n.from >= from && n.from < to && /formatting-(em|strong)/.test(n.name)) found = true;
			return !found;
		},
	});
	return found;
}

function buildInline(view: EditorView, host: EditorHost): DecorationSet {
	const { state } = view;
	const live = isLivePreview(state) && host.enabled();
	const sourcePath = sourcePathOf(state);
	const frontmatter = host.frontmatterFor(sourcePath);
	const tree = syntaxTree(state);
	const gen = host.generation();
	const ranges: Range<Decoration>[] = [];

	for (const vr of view.visibleRanges) {
		for (let pos = vr.from; pos <= vr.to; ) {
			const line = state.doc.lineAt(pos);
			pos = line.to + 1;
			const text = line.text;
			if (!/[:{]/.test(text)) continue;
			if (matchOpener(text) || matchCloser(text) !== null || matchSlot(text) !== null) continue;
			const lineNode = tree.resolveInner(line.from, 1).name;
			if (BLOCK_LINE_NODES.test(lineNode)) continue;

			let strayEmphasisFrom = -1;
			for (const m of scanInline(text, { source: true, isKnown: (n) => host.isKnown(n) })) {
				const at = (o: number) => line.from + o;
				const nodeName = tree.resolveInner(at(m.from), 1).name;
				if (INLINE_SKIP.test(nodeName)) continue;
				const touching = !live || selectionTouches(state, at(m.from), at(m.to));
				addInline(ranges, m, text, at, touching, frontmatter, host, sourcePath, gen);
				const attrsFrom = m.kind === "attrs" ? m.from : m.attrsFrom;
				if (strayEmphasisFrom < 0 && attrsFrom !== null && opensEmphasis(tree, at(attrsFrom), at(m.to))) strayEmphasisFrom = at(m.to);
			}
			if (strayEmphasisFrom >= 0 && strayEmphasisFrom < line.to) {
				ranges.push(mark("comark-no-emphasis").range(strayEmphasisFrom, line.to));
			}
		}
	}
	return Decoration.set(ranges, true);
}

function addInline(
	ranges: Range<Decoration>[],
	m: InlineMatch,
	text: string,
	at: (o: number) => number,
	touching: boolean,
	frontmatter: Props,
	host: EditorHost,
	sourcePath: string,
	gen: number,
): void {
	switch (m.kind) {
		case "component": {
			if (!touching) {
				const content = m.content ? text.slice(m.content.from, m.content.to) : null;
				const widget = new InlineWidget(host, m.name, m.attrs ?? {}, content, sourcePath, gen, text.slice(m.from, m.to));
				ranges.push(Decoration.replace({ widget }).range(at(m.from), at(m.to)));
				return;
			}
			const nameEnd = m.from + 1 + m.name.length;
			ranges.push(mark("comark-syntax comark-syntax-name").range(at(m.from), at(nameEnd)));
			if (m.content) {
				ranges.push(mark("comark-syntax").range(at(m.content.from - 1), at(m.content.from)));
				ranges.push(mark("comark-syntax").range(at(m.content.to), at(m.content.to + 1)));
			}
			if (m.attrsFrom !== null) ranges.push(mark("comark-syntax comark-syntax-attrs").range(at(m.attrsFrom), at(m.to)));
			return;
		}
		case "span": {
			if (m.content.to > m.content.from) {
				const cls = touching ? "comark-span" : "comark-span comark-span-rendered";
				ranges.push(attrMark(m.attrs, frontmatter, cls).range(at(m.content.from), at(m.content.to)));
			}
			if (!touching) {
				ranges.push(hide.range(at(m.from), at(m.content.from)));
				ranges.push(hide.range(at(m.content.to), at(m.to)));
			} else {
				ranges.push(mark("comark-syntax").range(at(m.from), at(m.content.from)));
				ranges.push(mark("comark-syntax").range(at(m.content.to), at(m.content.to + 1)));
				ranges.push(mark("comark-syntax comark-syntax-attrs").range(at(m.attrsFrom), at(m.to)));
			}
			return;
		}
		case "attrs": {
			const start = constructStart(text, m.from, m.prev);
			if (start !== null && start < m.from) ranges.push(attrMark(m.attrs, frontmatter, "comark-attrs-target").range(at(start), at(m.from)));
			ranges.push((touching ? mark("comark-syntax comark-syntax-attrs") : hide).range(at(m.from), at(m.to)));
			return;
		}
		case "block-attrs": {
			const lineFrom = at(0);
			const props = resolveProps(m.attrs, null, { frontmatter });
			const attributes: Record<string, string> = {};
			let cls = "comark-block-attrs";
			for (const [k, v] of Object.entries(props)) {
				if (v === undefined || v === null || v === false || /^on/i.test(k)) continue;
				if (k === "class") cls += ` ${String(v)}`;
				else if (k === "id" || k === "style" || k.startsWith("data-") || k.startsWith("aria-")) attributes[k] = String(v);
			}
			ranges.push(Decoration.line({ class: cls, attributes }).range(lineFrom));
			ranges.push((touching ? mark("comark-syntax comark-syntax-attrs") : hide).range(at(touching ? m.attrsFrom : m.from), at(m.to)));
			return;
		}
	}
}

export function inlinePlugin(host: EditorHost) {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = buildInline(view, host);
			}
			update(u: ViewUpdate) {
				const refresh = u.transactions.some((t) => t.effects.some((e) => e.is(refreshEffect)));
				const modeChanged = isLivePreview(u.startState) !== isLivePreview(u.state);
				if (u.docChanged || u.viewportChanged || u.selectionSet || refresh || modeChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
					this.decorations = buildInline(u.view, host);
				}
			}
		},
		{ decorations: (v) => v.decorations },
	);
}

export function comarkEditorExtension(host: EditorHost): Extension {
	return [blockField(host), inlinePlugin(host)];
}

/** Ask every open editor to rebuild Comark decorations. */
export function refreshEditors(views: EditorView[]): void {
	for (const v of views) v.dispatch({ effects: refreshEffect.of(null) });
}

