import type { App } from "obsidian";
import { Component as PreactComponent, h, render, type ComponentChildren } from "preact";
import { ComarkContext, type ComarkContextValue } from "./context";
import { resolveBound, type Props, type PropValue } from "./props";
import type { ComponentRegistry, LoadedComponent } from "./registry";

/**
 * Components render as custom elements: `::card` -> `<comark-card>`.
 *
 * The element owns an open shadow root where the Preact component (or HTML template)
 * renders. Markdown content passed to the component stays in the light DOM as
 * `<div slot="name">` children, so Obsidian's rendering and styling of that content
 * is untouched and the component places it with `<slot>` / `<slot name="...">`.
 *
 * Custom element classes can never be unregistered, so the classes only delegate to
 * whichever runtime is current. Reloading the plugin swaps the runtime in place.
 */

export interface HostState {
	name: string;
	props: Props;
	inline: boolean;
	sourcePath: string;
	frontmatter: Props;
}

const STATE = Symbol.for("comark.state");

type HostElement = HTMLElement & { [STATE]?: HostState };

interface RuntimeApi {
	connected(el: HostElement): void;
	disconnected(el: HostElement): void;
}

declare global {
	interface Window {
		__comarkRuntime?: RuntimeApi;
	}
}

const currentRuntime = (): RuntimeApi | undefined => window.__comarkRuntime;

export function tagFor(name: string): string {
	return `comark-${name.toLowerCase()}`;
}

/** Define `comark-<name>` in the given window (main or pop-out) if needed. */
export function ensureElement(win: Window & typeof globalThis, name: string): void {
	const tag = tagFor(name);
	if (win.customElements.get(tag)) return;
	const Base = win.HTMLElement;
	win.customElements.define(
		tag,
		class extends Base {
			connectedCallback() {
				currentRuntime()?.connected(this);
			}
			disconnectedCallback() {
				currentRuntime()?.disconnected(this);
			}
		},
	);
}

export function setHostState(el: HTMLElement, state: HostState): void {
	(el as HostElement)[STATE] = state;
}

const BASE_CSS = `
:host { display: block; }
:host([data-comark-inline]) { display: inline; }
.comark-error {
	font-family: var(--font-monospace); font-size: var(--font-smaller);
	color: var(--text-error); border: 1px solid var(--text-error);
	border-radius: var(--radius-s); padding: 0.4em 0.6em; margin: 0.25em 0; white-space: pre-wrap;
}
`;

class ErrorBoundary extends PreactComponent<{ name: string; children?: ComponentChildren }, { error: Error | null }> {
	override state = { error: null as Error | null };
	static override getDerivedStateFromError(error: Error) {
		return { error };
	}
	override render() {
		const { error } = this.state;
		if (!error) return this.props.children;
		return h("div", null, h("div", { class: "comark-error" }, `<${tagFor(this.props.name)}> ${error.message}`), h("slot", null));
	}
}

const BINDING = /\{\{\s*([\w$.-]+)(?:\s*\|\|\s*(["'])(.*?)\2)?\s*\}\}/g;

function interpolate(text: string, scope: Props): string {
	return text.replace(BINDING, (_, path: string, _q, fallback?: string) => {
		const v = resolveBound(path, scope);
		if (v === undefined || v === null) return fallback ?? "";
		return typeof v === "object" ? JSON.stringify(v) : String(v);
	});
}

/**
 * Build an HTML template component's DOM. The template file is parsed once as inert
 * markup; `{{ prop }}` values are only ever written through textContent/setAttribute,
 * and scripts and inline event handlers are dropped.
 */
function renderTemplate(doc: Document, template: string, scope: Props): Node[] {
	const parsed = new DOMParser().parseFromString(`<!doctype html><body>${template}`, "text/html");
	parsed.querySelectorAll("script").forEach((s) => s.remove());
	const walker = parsed.createTreeWalker(parsed.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (n.nodeType === Node.TEXT_NODE) {
			if (n.textContent?.includes("{{")) n.textContent = interpolate(n.textContent, scope);
			continue;
		}
		const el = n as Element;
		for (const a of Array.from(el.attributes)) {
			const value = interpolate(a.value, scope);
			if (/^on/i.test(a.name) || (/^(href|src|action)$/.test(a.name) && /^\s*javascript:/i.test(value))) el.removeAttribute(a.name);
			else if (value !== a.value) el.setAttribute(a.name, value);
		}
	}
	return Array.from(parsed.body.childNodes).map((c) => doc.importNode(c, true));
}

const camel = (k: string) => k.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export class ComponentRuntime implements RuntimeApi {
	private live = new Set<HostElement>();
	private pendingUnmount = new Map<HostElement, number>();
	private sheets = new WeakMap<Window, Map<string, CSSStyleSheet>>();
	private attrObservers = new WeakMap<HostElement, MutationObserver>();

	constructor(
		private app: App,
		private registry: ComponentRegistry,
	) {}

	install(): void {
		window.__comarkRuntime = this;
	}

	uninstall(): void {
		for (const el of this.live) this.unmount(el);
		this.live.clear();
		if (window.__comarkRuntime === this) delete window.__comarkRuntime;
	}

	connected(el: HostElement): void {
		const t = this.pendingUnmount.get(el);
		if (t !== undefined) {
			window.clearTimeout(t);
			this.pendingUnmount.delete(el);
			return;
		}
		this.live.add(el);
		void this.mount(el);
	}

	disconnected(el: HostElement): void {
		// Obsidian moves rendered sections around; only unmount if it stays detached.
		this.pendingUnmount.set(
			el,
			window.setTimeout(() => {
				this.pendingUnmount.delete(el);
				if (!el.isConnected) {
					this.unmount(el);
					this.live.delete(el);
				}
			}, 1000),
		);
	}

	/** Re-render live components (all, or one by name) after their files changed. */
	refresh(name?: string): void {
		for (const el of this.live) {
			if (!name || this.stateOf(el).name === name.toLowerCase()) void this.mount(el);
		}
	}

	private unmount(el: HostElement): void {
		if (el.shadowRoot) render(null, el.shadowRoot);
		this.attrObservers.get(el)?.disconnect();
	}

	/** Elements created by the plugin carry state; ones written in templates fall back to attributes. */
	private stateOf(el: HostElement): HostState {
		const own = el[STATE];
		if (own) return own;
		const name = el.localName.replace(/^comark-/, "");
		const props: Props = {};
		for (const a of Array.from(el.attributes)) {
			if (a.name.startsWith("data-comark")) continue;
			if (a.name.startsWith(":")) props[camel(a.name.slice(1))] = resolveBound(a.value, {});
			else props[a.name === "class" || a.name.startsWith("data-") ? a.name : camel(a.name)] = a.value === "" ? true : a.value;
		}
		let parent: Node | null = el;
		let inherited: HostState | undefined;
		while (parent && !inherited) {
			const root = parent.getRootNode() as ShadowRoot | Document;
			parent = "host" in root ? root.host : null;
			inherited = (parent as HostElement | null)?.[STATE];
		}
		if (!this.attrObservers.has(el)) {
			const obs = new MutationObserver(() => void this.mount(el));
			obs.observe(el, { attributes: true });
			this.attrObservers.set(el, obs);
		}
		return {
			name,
			props,
			inline: el.hasAttribute("data-comark-inline"),
			sourcePath: inherited?.sourcePath ?? "",
			frontmatter: inherited?.frontmatter ?? {},
		};
	}

	private sheet(win: Window & typeof globalThis, cssText: string): CSSStyleSheet {
		let byText = this.sheets.get(win);
		if (!byText) this.sheets.set(win, (byText = new Map()));
		let s = byText.get(cssText);
		if (!s) {
			s = new win.CSSStyleSheet();
			s.replaceSync(cssText);
			byText.set(cssText, s);
		}
		return s;
	}

	private slotNames(el: HTMLElement): Set<string> {
		const names = new Set<string>();
		for (const child of Array.from(el.childNodes)) {
			if (child.nodeType === Node.ELEMENT_NODE) names.add((child as Element).getAttribute("slot") || "default");
			else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) names.add("default");
		}
		return names;
	}

	private async mount(el: HostElement): Promise<void> {
		const state = this.stateOf(el);
		const win = (el.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
		const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
		const generation = this.registry.generation;

		let loaded: LoadedComponent | null = null;
		let error: Error | null = null;
		try {
			loaded = await this.registry.load(state.name);
		} catch (e) {
			error = e instanceof Error ? e : new Error(String(e));
		}
		if (generation !== this.registry.generation || !el.isConnected) return;

		root.adoptedStyleSheets = [BASE_CSS, ...(loaded?.css ?? [])].map((c) => this.sheet(win, c));
		if (error || !loaded) {
			render(
				h(ErrorBoundary, { name: state.name }, h(Thrower, { error: error ?? new Error("component not found") })),
				root,
			);
			return;
		}

		const file = this.app.vault.getFileByPath(state.sourcePath);
		const ctx: ComarkContextValue = {
			app: this.app,
			host: el,
			name: state.name,
			sourcePath: state.sourcePath,
			file,
			frontmatter: state.frontmatter,
			slots: this.slotNames(el),
			inline: state.inline,
		};

		if (loaded.kind === "html") {
			render(null, root);
			const scope: Props = { ...state.props, props: state.props, frontmatter: state.frontmatter };
			root.replaceChildren(...renderTemplate(el.ownerDocument, loaded.template, scope));
			return;
		}
		const props = { ...state.props } as Record<string, PropValue>;
		render(
			h(ComarkContext.Provider, { value: ctx }, h(ErrorBoundary, { name: state.name }, h(loaded.component, props))),
			root,
		);
	}
}

function Thrower({ error }: { error: Error }): null {
	throw error;
}
