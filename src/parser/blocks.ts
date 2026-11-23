import { parseAttrsAt, type RawAttrs } from "./attrs";

/**
 * Line-based parser for Comark block components:
 *
 *   ::name{attrs}
 *   ```yaml [props]        (or a `---` fenced YAML block)
 *   key: value
 *   ```
 *   default slot markdown
 *   #slot-name
 *   named slot markdown
 *     :::nested
 *     ...
 *     :::
 *   ::
 *
 * Only component structure is parsed here. All Markdown between markers is kept as
 * line ranges so Obsidian can render it (wikilinks, embeds, callouts, ...).
 * Line numbers are 0-based and ranges are inclusive.
 */

export interface MarkdownNode {
	type: "markdown";
	startLine: number;
	endLine: number;
}

export interface SlotNode {
	name: string;
	/** Line of the `#name` marker, or null for the implicit default slot. */
	markerLine: number | null;
	children: BlockNode[];
}

export interface ComponentNode {
	type: "component";
	name: string;
	attrs: RawAttrs;
	/** Raw YAML from a `yaml [props]` fence or `---` block, if any. */
	yaml: string | null;
	colons: number;
	/** Indentation (in characters) of the opening marker. Content is dedented by this much. */
	indent: number;
	startLine: number;
	/** Closing marker line, or the last line of the document when unclosed. */
	endLine: number;
	closed: boolean;
	slots: SlotNode[];
}

export type BlockNode = MarkdownNode | ComponentNode;

export interface ParsedDoc {
	lines: string[];
	nodes: BlockNode[];
	/** Index of the first line after frontmatter (0 when there is none). */
	bodyStart: number;
}

const OPENER = /^([ \t]*)(:{2,})([A-Za-z][\w-]*)[ \t]*(\{.*)?$/;
const CLOSER = /^[ \t]*(:{2,})[ \t]*$/;
const SLOT = /^[ \t]*#([\w-]+)[ \t]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const YAML_PROPS_FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*ya?ml[ \t]+\[props\][ \t]*$/;

export interface OpenerMatch {
	indent: number;
	colons: number;
	name: string;
	attrs: RawAttrs;
}

export function matchOpener(line: string): OpenerMatch | null {
	const m = OPENER.exec(line);
	if (!m) return null;
	let attrs: RawAttrs = {};
	if (m[4] !== undefined) {
		const rest = m[4];
		const parsed = parseAttrsAt(rest, 0);
		if (!parsed || rest.slice(parsed.end).trim() !== "") return null;
		attrs = parsed.attrs;
	}
	return { indent: m[1].length, colons: m[2].length, name: m[3], attrs };
}

export function matchCloser(line: string): number | null {
	const m = CLOSER.exec(line);
	return m ? m[1].length : null;
}

export function matchSlot(line: string): string | null {
	const m = SLOT.exec(line);
	return m ? m[1] : null;
}

function fenceCloses(line: string, fence: { char: string; len: number }): boolean {
	const t = line.trim();
	if (t.length < fence.len || t[0] !== fence.char) return false;
	for (const c of t) if (c !== fence.char) return false;
	return true;
}

interface Frame {
	comp: ComponentNode;
	slot: SlotNode;
}

export function parseBlocks(text: string, opts: { frontmatter?: boolean } = {}): ParsedDoc {
	const lines = text.split(/\r?\n/);
	const nodes: BlockNode[] = [];
	const stack: Frame[] = [];
	let fence: { char: string; len: number } | null = null;
	let i = 0;

	if (opts.frontmatter !== false && lines[0] === "---") {
		for (let j = 1; j < lines.length; j++) {
			if (lines[j] === "---" || lines[j] === "...") {
				i = j + 1;
				break;
			}
		}
	}
	const bodyStart = i;

	const children = () => (stack.length ? stack[stack.length - 1].slot.children : nodes);
	const addMarkdown = (line: number) => {
		const ch = children();
		const last = ch[ch.length - 1];
		if (last && last.type === "markdown" && last.endLine === line - 1) last.endLine = line;
		else ch.push({ type: "markdown", startLine: line, endLine: line });
	};
	const close = (depth: number, endLine: number, closed: boolean) => {
		while (stack.length > depth) {
			const f = stack.pop()!;
			f.comp.endLine = endLine;
			f.comp.closed = closed;
		}
	};

	for (; i < lines.length; i++) {
		const line = lines[i];

		if (fence) {
			addMarkdown(i);
			if (fenceCloses(line, fence)) fence = null;
			continue;
		}

		const opener = matchOpener(line);
		if (opener && (stack.length > 0 || opener.indent <= 3)) {
			const comp: ComponentNode = {
				type: "component",
				name: opener.name,
				attrs: opener.attrs,
				yaml: null,
				colons: opener.colons,
				indent: opener.indent,
				startLine: i,
				endLine: lines.length - 1,
				closed: false,
				slots: [],
			};
			const slot: SlotNode = { name: "default", markerLine: null, children: [] };
			comp.slots.push(slot);
			children().push(comp);
			stack.push({ comp, slot });

			// Block props must come right after the opening line.
			const next = lines[i + 1];
			if (next !== undefined) {
				const yamlFence = YAML_PROPS_FENCE.exec(next);
				const isDashes = next.trim() === "---";
				if (yamlFence || isDashes) {
					const f = yamlFence ? { char: yamlFence[1][0], len: yamlFence[1].length } : null;
					for (let j = i + 2; j < lines.length; j++) {
						const done = f ? fenceCloses(lines[j], f) : lines[j].trim() === "---";
						if (done) {
							comp.yaml = dedent(lines.slice(i + 2, j), opener.indent).join("\n");
							i = j;
							break;
						}
					}
				}
			}
			continue;
		}

		if (stack.length) {
			const closer = matchCloser(line);
			if (closer !== null) {
				let target = -1;
				for (let d = stack.length - 1; d >= 0; d--) {
					if (stack[d].comp.colons === closer) {
						target = d;
						break;
					}
				}
				if (target < 0 && stack[stack.length - 1].comp.colons > closer) target = stack.length - 1;
				if (target >= 0) {
					close(target, i, true);
					continue;
				}
			}

			const slotName = matchSlot(line);
			if (slotName !== null) {
				const top = stack[stack.length - 1];
				const slot: SlotNode = { name: slotName, markerLine: i, children: [] };
				top.comp.slots.push(slot);
				top.slot = slot;
				continue;
			}
		}

		const f = FENCE.exec(line);
		if (f) fence = { char: f[1][0], len: f[1].length };
		addMarkdown(i);
	}
	close(0, lines.length - 1, false);
	return { lines, nodes, bodyStart };
}

/** Strip up to `n` leading spaces/tabs from each line. */
export function dedent(lines: string[], n: number): string[] {
	if (n <= 0) return lines;
	return lines.map((l) => {
		let k = 0;
		while (k < n && k < l.length && (l[k] === " " || l[k] === "\t")) k++;
		return l.slice(k);
	});
}

/** Source text of a markdown node, dedented for its enclosing component. */
export function markdownText(doc: ParsedDoc, node: MarkdownNode, indent: number): string {
	return dedent(doc.lines.slice(node.startLine, node.endLine + 1), indent).join("\n");
}

/** Raw source of a component, including its markers. */
export function componentSource(doc: ParsedDoc, node: ComponentNode): string {
	return doc.lines.slice(node.startLine, node.endLine + 1).join("\n");
}

/** Slots grouped by name with blank-only markdown dropped. */
export function nonEmptySlots(doc: ParsedDoc, comp: ComponentNode): Map<string, BlockNode[]> {
	const out = new Map<string, BlockNode[]>();
	for (const slot of comp.slots) {
		const kids = slot.children.filter(
			(c) => c.type === "component" || markdownText(doc, c, 0).trim() !== "",
		);
		if (!kids.length) continue;
		const list = out.get(slot.name) ?? [];
		list.push(...kids);
		out.set(slot.name, list);
	}
	return out;
}

/** Top-level components overlapping the inclusive line range. */
export function componentsInRange(doc: ParsedDoc, start: number, end: number): ComponentNode[] {
	return doc.nodes.filter(
		(n): n is ComponentNode => n.type === "component" && n.startLine <= end && n.endLine >= start,
	);
}
