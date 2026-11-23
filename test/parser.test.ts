import { describe, expect, it } from "vitest";
import { parseMarkdown } from "comark";
import { parseAttrs, findAttrsEnd } from "../src/parser/attrs";
import { parseBlocks, nonEmptySlots, type BlockNode, type ParsedDoc } from "../src/parser/blocks";
import { scanInline } from "../src/parser/inline";

describe("attrs", () => {
	it("parses every attribute form like Comark", () => {
		expect(parseAttrs(`a=b c='d e' f="g" .h .i #j k :l='{"m":1}' data-x=1`)).toEqual({
			a: "b",
			c: "d e",
			f: "g",
			class: "h i",
			id: "j",
			":k": "true",
			":l": '{"m":1}',
			"data-x": "1",
		});
	});
	it("handles escapes and rejects malformed input", () => {
		expect(parseAttrs(`t="say \\"hi\\""`)).toEqual({ t: 'say "hi"' });
		expect(parseAttrs(`t="open`)).toBeNull();
		expect(parseAttrs(`.`)).toBeNull();
	});
	it("finds the end of a block, respecting quotes", () => {
		expect(findAttrsEnd(`{a="}"} rest`, 0)).toBe(7);
		expect(findAttrsEnd(`{a\n}`, 0)).toBe(-1);
	});
});

/** Reduce our parse tree to the same shape as Comark's AST (names, props, slots). */
function shape(doc: ParsedDoc, nodes: BlockNode[]): unknown[] {
	const out: unknown[] = [];
	for (const n of nodes) {
		if (n.type === "markdown") continue;
		const slots: Record<string, unknown[]> = {};
		for (const [name, kids] of nonEmptySlots(doc, n)) slots[name] = shape(doc, kids);
		out.push({ name: n.name, attrs: n.attrs, yaml: n.yaml !== null, slots: Object.keys(slots), children: slots });
	}
	return out;
}

type Ast = [string, Record<string, unknown>, ...unknown[]];
const HTML = new Set(["p", "h1", "h2", "h3", "pre", "code", "ul", "li", "strong", "em", "a", "blockquote"]);

/** Same reduction of Comark's AST. Props from YAML are dropped (we only flag YAML presence). */
function comarkShape(nodes: unknown[]): unknown[] {
	const out: unknown[] = [];
	for (const n of nodes) {
		if (!Array.isArray(n)) continue;
		const [tag, props, ...kids] = n as Ast;
		if (HTML.has(tag)) {
			out.push(...comarkShape(kids));
			continue;
		}
		if (tag === "template") continue;
		const slots: Record<string, unknown[]> = {};
		const def = kids.filter((k) => !(Array.isArray(k) && k[0] === "template"));
		if (def.length) slots.default = comarkShape(def);
		for (const k of kids) if (Array.isArray(k) && k[0] === "template") slots[(k[1] as { name: string }).name] = comarkShape(k.slice(2));
		out.push({ name: tag, props, slots: Object.keys(slots), children: slots });
	}
	return out;
}

const blockCases: Record<string, string> = {
	simple: "::alert{type=\"info\"}\nThis is **important**.\n::",
	empty: "::divider\n::",
	attrsSpace: "::aa {x=1}\n::",
	unclosed: "::aa\nhello\n\nworld",
	nestedSameColons: "::aa\n::bb\nx\n::\n::",
	nestedMoreColons: "::outer\nouter\n\n:::inner{variant=\"compact\"}\ninner\n:::\n\nmore\n::",
	deep: "::level-1\n  :::level-2\n    ::::level-3\n    Content\n    ::::\n  :::\n::",
	slots: "::card\n#header\n## Title\n\n#content\nMain\n\n#footer\nFoot\n::",
	explicitDefault: "::card\n#default\nThis is **default**.\n\n#footer\nFooter\n::",
	fenceInside: "::aa\n~~~\n::\n~~~\n::",
	fenceOutside: "```\n::aa\n```\n::bb\nz\n::",
	slotLooksLikeHeading: "::aa\n# Title\nx\n::",
	notASlot: "::aa\n#foo bar\nx\n::",
	yamlFence: "::card{.featured}\n```yaml [props]\ntitle: T\n```\nBody\n::",
	yamlDashes: "::aa\n---\nt: 1\n---\nbody\n::",
	twoTopLevel: "::aa\nx\n::\n\ntext\n\n::bb{c=d}\ny\n::",
	notInline: "text ::aa\n::",
	closerWithMoreColons: "::aa\nx\n:::\ny\n::",
};

describe("blocks match Comark's structure", () => {
	for (const [name, src] of Object.entries(blockCases)) {
		it(name, async () => {
			const ours = parseBlocks(src);
			const theirs = comarkShape((await parseMarkdown(src)).nodes as unknown[]);
			const strip = (x: unknown[]): unknown => JSON.parse(JSON.stringify(x, (k, v) => (k === "yaml" || k === "attrs" || k === "props" ? undefined : v)));
			expect(strip(shape(ours, ours.nodes) as unknown[])).toEqual(strip(theirs));
			// Inline attrs must agree (Comark also folds YAML props in; compare only the inline ones).
			const ourAttrs = (shape(ours, ours.nodes) as { attrs: Record<string, unknown> }[]).map((c) => c.attrs);
			const theirAttrs = (theirs as { props: Record<string, unknown> }[]).map((c) => c.props);
			ourAttrs.forEach((a, i) => expect(theirAttrs[i]).toMatchObject(a));
		});
	}

	it("records line ranges, yaml and dedent info", () => {
		const doc = parseBlocks("---\ntitle: x\n---\n::card{.featured}\n```yaml [props]\ntitle: T\n```\n#header\nH\n::\nafter");
		expect(doc.bodyStart).toBe(3);
		const card = doc.nodes[0];
		expect(card).toMatchObject({ type: "component", name: "card", startLine: 3, endLine: 9, closed: true, yaml: "title: T" });
		expect(doc.nodes[1]).toEqual({ type: "markdown", startLine: 10, endLine: 10 });
	});

	it("does not treat frontmatter --- as anything", () => {
		const doc = parseBlocks("---\na: 1\n---\n::x\n::");
		expect(doc.nodes.map((n) => n.type)).toEqual(["component"]);
	});
});

describe("inline", () => {
	const known = (n: string) => ["icon-star", "c"].includes(n);
	const kinds = (s: string, source = true) =>
		scanInline(s, { isKnown: known, source }).map((m) => [m.kind, s.slice(m.from, m.to)]);

	it("finds inline components", () => {
		expect(kinds("Click :button[Submit]{type=\"primary\"} or :badge[New] or :tooltip{text=x} :icon-star.")).toEqual([
			["component", ':button[Submit]{type="primary"}'],
			["component", ":badge[New]"],
			["component", ":tooltip{text=x}"],
			["component", ":icon-star"],
		]);
	});
	it("ignores colons that are not components", () => {
		expect(kinds("Note: time 10:30 http://x.com :smile: ::aa z:foo :unknown")).toEqual([]);
	});
	it("finds spans, element attrs and block attrs", () => {
		expect(kinds("[hi]{.a} **b**{.x} [l](u){target=_blank} `c`{.js} text {#p}")).toEqual([
			["span", "[hi]{.a}"],
			["attrs", "{.x}"],
			["attrs", "{target=_blank}"],
			["attrs", "{.js}"],
			["block-attrs", " {#p}"],
		]);
	});
	it("distinguishes span from paragraph attrs by the space", () => {
		expect(kinds("A paragraph [span] {attr=v}")).toEqual([["block-attrs", " {attr=v}"]]);
		expect(kinds("A paragraph [span]{attr=v}")).toEqual([["span", "[span]{attr=v}"]]);
	});
	it("leaves wikilinks, images, bindings and prose braces alone", () => {
		expect(kinds("[[Note]]{.x} ![img](a.png) {{ data.x }} use {x} here")).toEqual([]);
	});
	it("handles nested brackets and placeholders", () => {
		const s = "[a \uFFFC [b] c]{.x} \uFFFC{.y}";
		expect(kinds(s, false)).toEqual([["span", "[a \uFFFC [b] c]{.x}"], ["attrs", "{.y}"]]);
	});
});
