import { MarkdownRenderChild, MarkdownRenderer, MarkdownView, type Component, type MarkdownPostProcessorContext } from "obsidian";
import { componentsInRange, parseBlocks, type ComponentNode, type ParsedDoc } from "./parser/blocks";
import { processInline } from "./inline-dom";
import { createSpan, renderBlockComponent, renderInlineComponent, type RenderEnv } from "./runtime/render";
import type { Props } from "./runtime/props";
import type ComarkPlugin from "./main";

/**
 * Reading view.
 *
 * Obsidian renders a note as independent sections (roughly: blocks separated by blank
 * lines) and calls post processors once per section. A `::component ... ::` usually
 * spans several sections, so:
 *
 * - the section containing the opening marker renders the whole component (we have the
 *   full source via getSectionInfo),
 * - sections that fall inside a component started earlier are emptied and hidden,
 * - sections that mix plain Markdown with components re-render the plain parts.
 *
 * Obsidian only re-renders sections whose text changed, so when a hidden section is
 * re-rendered we refresh the component that owns it, and when the component layout of
 * the note changes we ask the view for a full re-render.
 */

const MARKER = /^[ \t]*:{2,}[A-Za-z]/m;

interface RenderedHost {
	sectionEl: HTMLElement;
	ctx: MarkdownPostProcessorContext;
	/** Which of the components starting in its section this is (sections can hold several). */
	indexInSection: number;
	source: string;
	child: MarkdownRenderChild;
}

export class ReadingProcessor {
	private parseCache = new Map<string, { text: string; doc: ParsedDoc }>();
	private layouts = new Map<string, string>();
	private hosts = new Map<string, Set<RenderedHost>>();
	private refreshTimers = new Map<string, number>();

	constructor(private plugin: ComarkPlugin) {}

	private parse(path: string, text: string): ParsedDoc {
		const hit = this.parseCache.get(path);
		if (hit && hit.text === text) return hit.doc;
		const doc = parseBlocks(text);
		this.parseCache.set(path, { text, doc });
		return doc;
	}

	private frontmatter(ctx: MarkdownPostProcessorContext): Props {
		return (ctx.frontmatter as Props | undefined) ?? (this.plugin.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter as Props | undefined) ?? {};
	}

	env(sourcePath: string, frontmatter: Props, owner: Component): RenderEnv {
		return {
			app: this.plugin.app,
			registry: this.plugin.registry,
			sourcePath,
			frontmatter,
			owner,
			calloutFallback: this.plugin.settings.calloutFallback,
		};
	}

	process = async (el: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> => {
		if (!this.plugin.settings.readingView) return;
		const info = ctx.getSectionInfo(el);
		if (info && MARKER.test(info.text)) {
			const handled = this.processBlocks(el, ctx, info.text, info.lineStart, info.lineEnd);
			if (handled) return;
		}
		this.processInlineIn(el, ctx.sourcePath, this.frontmatter(ctx));
	};

	processInlineIn(el: HTMLElement, sourcePath: string, frontmatter: Props): void {
		const env = this.env(sourcePath, frontmatter, this.plugin);
		processInline(el, {
			isKnown: (n) => this.plugin.registry.has(n),
			frontmatter,
			createInline: (name, attrs, content, doc) => renderInlineComponent(env, name, attrs, content, doc),
			createSpan: (attrs, doc) => createSpan(doc, attrs, frontmatter),
		});
	}

	/** Returns true when the section overlapped a component and was fully handled here. */
	private processBlocks(el: HTMLElement, ctx: MarkdownPostProcessorContext, text: string, lineStart: number, lineEnd: number): boolean {
		const doc = this.parse(ctx.sourcePath, text);
		this.checkLayout(ctx.sourcePath, doc);
		const comps = componentsInRange(doc, lineStart, lineEnd);
		if (!comps.length) return false;

		const ownedElsewhere = comps.filter((c) => c.startLine < lineStart);
		const startingHere = comps.filter((c) => c.startLine >= lineStart);
		// Lines of this section not covered by any component.
		const loose: [number, number][] = [];
		let run: number | null = null;
		for (let l = lineStart; l <= lineEnd; l++) {
			const covered = comps.some((c) => l >= c.startLine && l <= c.endLine);
			if (!covered && run === null) run = l;
			if (covered && run !== null) {
				loose.push([run, l - 1]);
				run = null;
			}
		}
		if (run !== null) loose.push([run, lineEnd]);
		const hasLooseText = loose.some(([a, b]) => doc.lines.slice(a, b + 1).join("").trim() !== "");

		if (ownedElsewhere.length) this.scheduleRefresh(ctx.sourcePath);

		if (!startingHere.length && !hasLooseText) {
			el.empty();
			el.addClass("comark-hidden-section");
			return true;
		}

		el.empty();
		el.removeClass("comark-hidden-section");
		const frontmatter = this.frontmatter(ctx);
		const pieces: { line: number; render: () => void }[] = [];
		for (const [a, b] of loose) {
			const md = doc.lines.slice(a, b + 1).join("\n");
			if (!md.trim()) continue;
			pieces.push({
				line: a,
				render: () => {
					const div = el.createDiv();
					const child = new MarkdownRenderChild(div);
					ctx.addChild(child);
					void MarkdownRenderer.render(this.plugin.app, md, div, ctx.sourcePath, child);
				},
			});
		}
		startingHere.forEach((c, i) => {
			pieces.push({ line: c.startLine, render: () => this.mountComponent(el, ctx, doc, c, i, frontmatter) });
		});
		pieces.sort((x, y) => x.line - y.line).forEach((p) => p.render());
		return true;
	}

	private mountComponent(
		sectionEl: HTMLElement,
		ctx: MarkdownPostProcessorContext,
		doc: ParsedDoc,
		node: ComponentNode,
		indexInSection: number,
		frontmatter: Props,
	): void {
		const wrap = sectionEl.createDiv({ cls: "comark-block-wrap" });
		const child = new MarkdownRenderChild(wrap);
		ctx.addChild(child);
		wrap.appendChild(renderBlockComponent(this.env(ctx.sourcePath, frontmatter, child), doc, node, {}, wrap.ownerDocument));
		const host: RenderedHost = {
			sectionEl: wrap,
			ctx,
			indexInSection,
			source: doc.lines.slice(node.startLine, node.endLine + 1).join("\n"),
			child,
		};
		let set = this.hosts.get(ctx.sourcePath);
		if (!set) this.hosts.set(ctx.sourcePath, (set = new Set()));
		set.add(host);
		child.register(() => set.delete(host));
	}

	/** Re-render components of a note whose source changed without their first section changing. */
	private scheduleRefresh(path: string): void {
		window.clearTimeout(this.refreshTimers.get(path));
		this.refreshTimers.set(
			path,
			window.setTimeout(() => {
				this.refreshTimers.delete(path);
				for (const host of this.hosts.get(path) ?? []) this.refreshHost(path, host);
			}, 30),
		);
	}

	private refreshHost(path: string, host: RenderedHost): void {
		if (!host.sectionEl.isConnected) return;
		const section = host.sectionEl.parentElement;
		const info = section && host.ctx.getSectionInfo(section);
		if (!info) return;
		const doc = this.parse(path, info.text);
		const target = doc.nodes.filter(
			(n): n is ComponentNode => n.type === "component" && n.startLine >= info.lineStart && n.startLine <= info.lineEnd,
		)[host.indexInSection];
		if (!target) return;
		const source = doc.lines.slice(target.startLine, target.endLine + 1).join("\n");
		if (source === host.source) return;
		host.source = source;
		host.child.unload();
		const child = new MarkdownRenderChild(host.sectionEl);
		host.ctx.addChild(child);
		host.child = child;
		host.sectionEl.empty();
		host.sectionEl.appendChild(
			renderBlockComponent(this.env(path, this.frontmatter(host.ctx), child), doc, target, {}, host.sectionEl.ownerDocument),
		);
	}

	/**
	 * When components are added or removed, or one loses/gains its closing marker, sections
	 * that Obsidian won't re-render (their text is unchanged) may now be hidden or visible
	 * wrongly, so re-render the views. Line shifts and edits inside a component don't need
	 * this: changed sections are re-processed and the owning component is refreshed.
	 */
	private checkLayout(path: string, doc: ParsedDoc): void {
		const layout = doc.nodes
			.filter((n): n is ComponentNode => n.type === "component")
			.map((n) => (n.closed ? "c" : "o"))
			.join("");
		const prev = this.layouts.get(path);
		this.layouts.set(path, layout);
		if (prev !== undefined && prev !== layout) this.rerenderViews(path);
	}

	private rerenderTimer = 0;
	rerenderViews(path?: string): void {
		window.clearTimeout(this.rerenderTimer);
		this.rerenderTimer = window.setTimeout(() => {
			this.plugin.app.workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (view instanceof MarkdownView && (!path || view.file?.path === path) && view.getMode() === "preview") {
					view.previewMode.rerender(true);
				}
			});
		}, 50);
	}

	clear(): void {
		this.parseCache.clear();
		this.layouts.clear();
		this.hosts.clear();
	}
}
