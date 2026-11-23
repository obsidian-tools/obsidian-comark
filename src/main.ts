import { MarkdownView, Notice, Plugin, PluginSettingTab, Setting, TFolder, normalizePath, type App, type Component, type TAbstractFile, type WorkspaceLeaf } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { ComponentRegistry } from "./runtime/registry";
import { ComponentRuntime } from "./runtime/element";
import { ReadingProcessor } from "./reading";
import { comarkEditorExtension, refreshEditors, type EditorHost } from "./editor/live-preview";
import type { Props } from "./runtime/props";
import { EXAMPLES } from "./examples";

export interface ComarkSettings {
	componentsFolder: string;
	readingView: boolean;
	livePreview: boolean;
	calloutFallback: boolean;
}

const DEFAULTS: ComarkSettings = {
	componentsFolder: "_components",
	readingView: true,
	livePreview: true,
	calloutFallback: true,
};

export default class ComarkPlugin extends Plugin {
	override settings: ComarkSettings = { ...DEFAULTS };
	registry!: ComponentRegistry;
	runtime!: ComponentRuntime;
	reading!: ReadingProcessor;

	override async onload(): Promise<void> {
		this.settings = { ...DEFAULTS, ...((await this.loadData()) as Partial<ComarkSettings> | null) };
		this.registry = new ComponentRegistry(this.app, () => this.settings.componentsFolder);
		this.runtime = new ComponentRuntime(this.app, this.registry);
		this.runtime.install();
		this.reading = new ReadingProcessor(this);

		this.registerMarkdownPostProcessor((el, ctx) => this.reading.process(el, ctx));
		this.registerEditorExtension(comarkEditorExtension(this.editorHost()));

		this.app.workspace.onLayoutReady(() => {
			this.registry.rebuildIndex();
			this.refreshAll(true);
			const onChange = (file: TAbstractFile, oldPath?: string) => this.registry.handleChange(file, oldPath);
			this.registerEvent(this.app.vault.on("create", (f) => onChange(f)));
			this.registerEvent(this.app.vault.on("modify", (f) => onChange(f)));
			this.registerEvent(this.app.vault.on("delete", (f) => onChange(f)));
			this.registerEvent(this.app.vault.on("rename", (f, old) => onChange(f, old)));
		});
		this.registerEvent(
			this.registry.on("changed", (structural: unknown) => this.refreshAll(structural === true)),
		);
		// Frontmatter feeds `:prop="frontmatter.x"` bindings.
		this.registerEvent(this.app.metadataCache.on("changed", (file) => this.refreshEditorsFor(file.path)));

		this.addCommand({
			id: "reload-components",
			name: "Reload components",
			callback: () => {
				this.registry.invalidate();
				this.registry.rebuildIndex();
				this.refreshAll(true);
				new Notice(`Comark: ${this.registry.names().length} component(s) loaded`);
			},
		});
		this.addCommand({
			id: "create-example-components",
			name: "Create example components",
			callback: () => void this.createExamples(),
		});
		this.addSettingTab(new ComarkSettingTab(this.app, this));
	}

	override onunload(): void {
		this.runtime.uninstall();
		this.registry.unload();
		this.reading.clear();
	}

	private editorHost(): EditorHost {
		return {
			isKnown: (n) => this.registry.has(n),
			makeEnv: (sourcePath: string, owner: Component) => this.reading.env(sourcePath, this.frontmatterFor(sourcePath), owner),
			frontmatterFor: (p) => this.frontmatterFor(p),
			enabled: () => this.settings.livePreview,
			generation: () => this.registry.generation,
		};
	}

	frontmatterFor(path: string): Props {
		return (this.app.metadataCache.getCache(path)?.frontmatter as Props | undefined) ?? {};
	}

	private editorViews(path?: string): EditorView[] {
		const views: EditorView[] = [];
		this.app.workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
			const v = leaf.view;
			if (!(v instanceof MarkdownView) || (path && v.file?.path !== path)) return;
			// SAFETY: MarkdownView's editor is CodeMirror 6 on every supported Obsidian version; `cm` is its EditorView.
			const cm = (v.editor as unknown as { cm?: EditorView }).cm;
			if (cm) views.push(cm);
		});
		return views;
	}

	private refreshEditorsFor(path: string): void {
		refreshEditors(this.editorViews(path));
	}

	/** Re-render everything that shows components. Structural = components added/removed. */
	refreshAll(structural: boolean): void {
		this.runtime.refresh();
		refreshEditors(this.editorViews());
		if (structural) this.reading.rerenderViews();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.registry.invalidate();
		this.registry.rebuildIndex();
		this.refreshAll(true);
	}

	private async createExamples(): Promise<void> {
		const folder = normalizePath(this.settings.componentsFolder);
		if (!(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) await this.app.vault.createFolder(folder);
		let created = 0;
		for (const [name, content] of Object.entries(EXAMPLES)) {
			const path = `${folder}/${name}`;
			if (this.app.vault.getAbstractFileByPath(path)) continue;
			await this.app.vault.create(path, content);
			created++;
		}
		new Notice(`Comark: created ${created} example file(s) in ${folder}/`);
	}
}

class ComarkSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: ComarkPlugin,
	) {
		super(app, plugin);
	}

	override display(): void {
		const { containerEl } = this;
		containerEl.empty();
		new Setting(containerEl)
			.setName("Components folder")
			.setDesc("Vault folder with component files: name.js (Preact + htm), name.html (template), name.css (styles). Files starting with _ are helpers.")
			.addText((t) =>
				t.setValue(this.plugin.settings.componentsFolder).onChange(async (v) => {
					this.plugin.settings.componentsFolder = v.trim() || DEFAULTS.componentsFolder;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Render in Reading view")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.readingView).onChange(async (v) => {
					this.plugin.settings.readingView = v;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Render in Live Preview")
			.setDesc("When off, Comark syntax is only highlighted in the editor.")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.livePreview).onChange(async (v) => {
					this.plugin.settings.livePreview = v;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Callout fallback")
			.setDesc("Render ::note, ::tip, ::warning, ::callout, ::alert, ... as Obsidian callouts when no component file defines them.")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.calloutFallback).onChange(async (v) => {
					this.plugin.settings.calloutFallback = v;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Loaded components")
			.setDesc(this.plugin.registry.names().sort().join(", ") || "None yet. Run “Comark: Create example components”.");
	}
}
