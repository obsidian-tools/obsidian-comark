// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { processInline, type InlineHooks } from "../src/inline-dom";
import { applyAttrs } from "../src/runtime/props";

const hooks: InlineHooks = {
	isKnown: (n) => n === "icon-star",
	frontmatter: { author: "Ada" },
	createInline(name, attrs, content, doc) {
		const el = doc.createElement(`x-${name}`);
		for (const [k, v] of Object.entries(attrs)) el.setAttribute(k.replace(/^:/, "bind-"), v);
		if (content) el.append(...content);
		return el;
	},
	createSpan(attrs, doc) {
		const s = doc.createElement("span");
		applyAttrs(s, attrs);
		return s;
	},
};

/** Run on HTML shaped like Obsidian's Reading view output. */
function fixture(html: string): HTMLElement {
	const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
	return document.importNode(parsed.body.firstElementChild as HTMLElement, true);
}

function run(html: string, h: InlineHooks = hooks): string {
	const root = fixture(html);
	processInline(root, h);
	return root.innerHTML;
}

describe("Reading view inline processing", () => {
	it("turns [text]{attrs} into spans, keeping nested formatting", () => {
		expect(run("<p>This is [<strong>Bold</strong> and <em>it</em>]{.highlight #x} done</p>")).toBe(
			'<p>This is <span class="highlight" id="x"><strong>Bold</strong> and <em>it</em></span> done</p>',
		);
	});

	it("applies attrs to the preceding element", () => {
		expect(run('<p><strong>b</strong>{.hl data-v="1"} and <a href="u">l</a>{target="_blank"}</p>')).toBe(
			'<p><strong class="hl" data-v="1">b</strong> and <a href="u" target="_blank">l</a></p>',
		);
	});

	it("creates inline components with and without content", () => {
		expect(run('<p>Click :button[<em>Go</em>]{type="primary"} or :icon-star now :unknown</p>')).toBe(
			'<p>Click <x-button type="primary"><em>Go</em></x-button> or <x-icon-star></x-icon-star> now :unknown</p>',
		);
	});

	it("applies trailing block attrs to headings, paragraphs and list items", () => {
		expect(run('<h1>Head {#hid .c}</h1><p>Para {x="1"}</p><ul><li>Item {a="2"}<ul><li>sub</li></ul></li></ul>')).toBe(
			'<h1 class="c" id="hid">Head</h1><p x="1">Para</p><ul><li a="2">Item<ul><li>sub</li></ul></li></ul>',
		);
	});

	it("undoes Obsidian tag links inside braces", () => {
		expect(run('<p>[t]{.a <a href="#id" class="tag">#id</a>}</p>')).toBe('<p><span class="a" id="id">t</span></p>');
	});

	it("leaves code and plain prose alone", () => {
		const html = "<p>Use <code>[x]{.y}</code> and {braces} here: ok</p>";
		expect(run(html)).toBe(html);
	});

	it("resolves bound props against frontmatter", () => {
		const out = run('<p>[x]{:title="frontmatter.author"}</p>', {
			...hooks,
			createSpan: (attrs, doc) => {
				const s = doc.createElement("span");
				s.title = attrs[":title"] === "frontmatter.author" ? "Ada" : "?";
				return s;
			},
		});
		expect(out).toBe('<p><span title="Ada">x</span></p>');
	});
});
