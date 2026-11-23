import { Events, normalizePath, TFile, type App, type TAbstractFile } from "obsidian";
import type { FunctionComponent } from "preact";
import { shimUrls, revokeShims } from "./shims";

/**
 * Indexes the components folder and loads component definitions from it.
 *
 *   _components/card.js      Preact + htm component (default export)
 *   _components/card.css     optional styles, scoped to the component's shadow root
 *   _components/note.html    HTML template component (`<slot>`s and `{{ prop }}` interpolation)
 *   _components/_shared.css  styles added to every component
 *   _components/_utils.js    files starting with `_` are helpers, importable but not components
 */

export interface ComponentFiles {
	name: string;
	js?: TFile;
	html?: TFile;
	css?: TFile;
}

export type LoadedComponent =
	| { kind: "preact"; name: string; component: FunctionComponent<Record<string, unknown>>; css: string[] }
	| { kind: "html"; name: string; template: string; css: string[] };

const dynamicImport = new Function("u", "return import(u)") as (url: string) => Promise<Record<string, unknown>>;

const IMPORT_RE =
	/(\bimport\s*\(\s*|\bimport\s+(?:[\w$*{},\s]+?\s+from\s+)?|\bexport\s+(?:[\w$*{},\s]+?\s+from\s+))(["'])([^"'\n]+)\2/g;

export function dirname(path: string): string {
	const i = path.lastIndexOf("/");
	return i < 0 ? "" : path.slice(0, i);
}

export function joinPath(base: string, rel: string): string {
	const parts = base ? base.split("/") : [];
	for (const seg of rel.split("/")) {
		if (seg === "" || seg === ".") continue;
		if (seg === "..") parts.pop();
		else parts.push(seg);
	}
	return parts.join("/");
}

export class ComponentRegistry extends Events {
	private index = new Map<string, ComponentFiles>();
	private sharedCss: TFile | null = null;
	private loaded = new Map<string, Promise<LoadedComponent | null>>();
	private moduleUrls = new Map<string, Promise<string>>();
	private blobUrls: string[] = [];
	/** Bumped whenever anything in the components folder changes. */
	generation = 0;

	constructor(
		private app: App,
		private folder: () => string,
	) {
		super();
	}

	get folderPath(): string {
		return normalizePath(this.folder() || "_components");
	}

	names(): string[] {
		return [...this.index.keys()];
	}

	has(name: string): boolean {
		return this.index.has(name.toLowerCase());
	}

	inFolder(file: TAbstractFile | string): boolean {
		const p = typeof file === "string" ? file : file.path;
		return p === this.folderPath || p.startsWith(`${this.folderPath}/`);
	}

	rebuildIndex(): void {
		this.generation++;
		const folder = this.folderPath;
		const index = new Map<string, ComponentFiles>();
		this.sharedCss = null;
		for (const f of this.app.vault.getFiles()) {
			if (dirname(f.path) !== folder) continue;
			const base = f.basename.toLowerCase();
			if (base === "_shared" && f.extension === "css") this.sharedCss = f;
			if (base.startsWith("_") || !/^[a-z][\w-]*$/.test(base)) continue;
			const entry = index.get(base) ?? { name: base };
			if (f.extension === "js" || f.extension === "mjs") entry.js = f;
			else if (f.extension === "html") entry.html = f;
			else if (f.extension === "css") entry.css = f;
			else continue;
			index.set(base, entry);
		}
		for (const [k, v] of index) if (!v.js && !v.html) index.delete(k);
		this.index = index;
	}

	/** Called for vault events. Returns true when the change affected components. */
	handleChange(file: TAbstractFile, oldPath?: string): boolean {
		if (!this.inFolder(file) && !(oldPath && this.inFolder(oldPath))) return false;
		const before = this.names().sort().join(",");
		this.invalidate();
		this.rebuildIndex();
		const structural = before !== this.names().sort().join(",");
		this.trigger("changed", structural);
		return true;
	}

	invalidate(): void {
		this.generation++;
		this.loaded.clear();
		this.moduleUrls.clear();
		const old = this.blobUrls;
		this.blobUrls = [];
		// Give in-flight imports a moment before revoking.
		window.setTimeout(() => old.forEach((u) => URL.revokeObjectURL(u)), 10_000);
	}

	load(name: string): Promise<LoadedComponent | null> {
		const key = name.toLowerCase();
		let p = this.loaded.get(key);
		if (!p) {
			p = this.doLoad(key);
			this.loaded.set(key, p);
		}
		return p;
	}

	private async readCss(...files: (TFile | null | undefined)[]): Promise<string[]> {
		const out: string[] = [];
		for (const f of files) if (f) out.push(await this.app.vault.cachedRead(f));
		return out;
	}

	private async doLoad(name: string): Promise<LoadedComponent | null> {
		const entry = this.index.get(name);
		if (!entry) return null;
		const css = await this.readCss(this.sharedCss, entry.css);
		if (entry.js) {
			const mod = await dynamicImport(await this.moduleUrl(entry.js.path, []));
			const component =
				(typeof mod.default === "function" && mod.default) ||
				Object.values(mod).find((v): v is FunctionComponent => typeof v === "function");
			if (!component) throw new Error(`${entry.js.path} has no default export. Export a Preact component function.`);
			if (typeof mod.styles === "string") css.push(mod.styles);
			return { kind: "preact", name, component: component as FunctionComponent<Record<string, unknown>>, css };
		}
		const template = await this.app.vault.cachedRead(entry.html!);
		return { kind: "html", name, template, css };
	}

	private moduleUrl(path: string, chain: string[]): Promise<string> {
		if (chain.includes(path)) return Promise.reject(new Error(`Circular import: ${[...chain, path].join(" -> ")}`));
		let p = this.moduleUrls.get(path);
		if (!p) {
			p = this.buildModule(path, [...chain, path]);
			this.moduleUrls.set(path, p);
		}
		return p;
	}

	private async buildModule(path: string, chain: string[]): Promise<string> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error(`Cannot find module "${path}"`);
		const code = await this.app.vault.cachedRead(file);
		const specs = new Set<string>();
		for (const m of code.matchAll(IMPORT_RE)) specs.add(m[3]);
		const resolved = new Map<string, string>();
		for (const spec of specs) resolved.set(spec, await this.resolveSpecifier(spec, path, chain));
		const rewritten = code.replace(IMPORT_RE, (all, head: string, q: string, spec: string) =>
			resolved.has(spec) ? `${head}${q}${resolved.get(spec)}${q}` : all,
		);
		const url = URL.createObjectURL(
			new Blob([`${rewritten}\n//# sourceURL=vault:///${encodeURI(path)}`], { type: "text/javascript" }),
		);
		this.blobUrls.push(url);
		return url;
	}

	private async resolveSpecifier(spec: string, importer: string, chain: string[]): Promise<string> {
		const shim = shimUrls()[spec];
		if (shim) return shim;
		if (/^(https?:|blob:|data:)/.test(spec)) return spec;
		if (spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/")) {
			let target = spec.startsWith("/") ? spec.slice(1) : joinPath(dirname(importer), spec);
			if (!/\.m?js$/.test(target)) {
				const candidates = [`${target}.js`, `${target}.mjs`, `${target}/index.js`];
				target = candidates.find((c) => this.app.vault.getAbstractFileByPath(c)) ?? target;
			}
			return this.moduleUrl(normalizePath(target), chain);
		}
		throw new Error(
			`Unknown import "${spec}" in ${importer}. Available: ${Object.keys(shimUrls()).join(", ")}, relative paths, or full URLs (e.g. https://esm.sh/...).`,
		);
	}

	unload(): void {
		this.blobUrls.forEach((u) => URL.revokeObjectURL(u));
		this.blobUrls = [];
		revokeShims();
	}
}
