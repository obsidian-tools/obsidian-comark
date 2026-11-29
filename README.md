# obsidian-comark

An Obsidian plugin (id `comark`, shown as **Comark**).

Adds [Comark](https://comark.dev) syntax to Obsidian without changing any Obsidian syntax:
block and inline components, attributes, and spans. Components are **Preact + htm** modules
(or plain HTML templates) that live in a folder of your vault and render as Web Components.

Works in Reading view and Live Preview. In Source mode, Comark syntax is only highlighted.

## Syntax

~~~md
::card{title="My Card" variant="accent"}
```yaml [props]
tags: [a, b]          # typed props (arrays, objects, numbers)
```
Body **markdown**, [[wikilinks]], embeds: anything Obsidian renders.

:::counter{start=3}
:::

#footer
Written by :badge{:label="frontmatter.author"}
::

Inline :badge[New]{color="green"}, a [span]{.cls style="color: red"},
**bold**{.important}, [link](https://x.y){target="_blank"}, `code`{.js}

# Heading {#custom-id}
A paragraph with attributes {data-x="1"}
~~~

- `:prop="frontmatter.x"` binds to the note's frontmatter (`props.x` reads the parent component's props).
- A standalone `:name` (without `[...]` or `{...}`) only counts as a component when a component
  with that name exists, so `Note: time 10:30`, URLs and `:emoji:` are left alone.

## Components

Put components in `_components/` (configurable). Run **Comark: Create example components**
for working examples.

| File | What it is |
|---|---|
| `card.js` | Preact component, default export. Used as `::card` / `:card`. |
| `card.css` | Styles for that component (scoped to its shadow root). |
| `note-box.html` | HTML template with `<slot>`s and `{{ prop }}` / `{{ prop \|\| "fallback" }}`. |
| `_shared.css` | Styles added to every component. |
| `_anything.js` | Helpers: not components, but importable (`import x from "./_anything.js"`). |

```js
// _components/card.js
import { html, useComark } from "comark";
import { useState } from "preact/hooks";

export default function Card({ title, collapsible = false }) {
	const { slots, frontmatter, app, sourcePath } = useComark();
	const [open, setOpen] = useState(true);
	return html`
		<article>
			<header onClick=${() => collapsible && setOpen(!open)}>${title}<slot name="header" /></header>
			${open && html`<slot />`}
			${slots.has("footer") && html`<footer><slot name="footer" /></footer>`}
		</article>`;
}

export const styles = `article { border: 1px solid var(--background-modifier-border); }`;
```

- **Imports:** `preact`, `preact/hooks`, `@preact/signals`, `htm`, `htm/preact`, `comark`
  (`html`, `h`, `Fragment`, `useComark`, `css`), relative paths, or full URLs (e.g. `https://esm.sh/...`).
- **Props** come from `{...}` and YAML. Kebab-case keys are camelCased (`trailing-icon` → `trailingIcon`).
  `class`, `id`, `data-*` and `aria-*` are also set on the host element, so CSS snippets can target them.
- **Slots:** Markdown content stays in the light DOM and is rendered by Obsidian. Place it with
  `<slot>` (default) and `<slot name="footer">` (`#footer`).
- **Theme:** Obsidian's CSS variables (`--background-secondary`, `--interactive-accent`, ...)
  reach inside components.
- **Hot reload:** saving a component file re-renders every place that uses it. Errors show inline.
- Every component is also a custom element, so `<comark-badge label="x">` works inside other templates.

## Fallbacks (no component file)

- `::note`, `::tip`, `::warning`, … and `::callout{color=…}` / `::alert{type=…}` → Obsidian callouts
  (can be turned off in settings).
- Native tags: `::div{.grid}`, `::details` (with `#summary`), `::section`, …; `::ul{…}`, `::table{…}`,
  `::blockquote{…}`, `::pre{…}` put their attributes on the wrapped element, as in Comark.
- Anything else → a dashed box showing the component name and its slots.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Components folder | `_components` | Vault folder holding component files (`name.js`, `name.html`, `name.css`). Files starting with `_` are helpers. |
| Render in Reading view | on | Render Comark components in Reading view. |
| Render in Live Preview | on | When off, Comark syntax is only highlighted in the editor. |
| Callout fallback | on | Render `::note`, `::tip`, `::warning`, `::callout`, `::alert`, … as Obsidian callouts when no component file defines them. |

The settings tab also lists the components currently loaded.

## Known limitations

- `#slot` lines are Obsidian tags too: they show in the tag pane and graph.
- Use `yaml [props]` fences rather than `---` blocks for props: Obsidian's editor reads `---` as a heading underline.
- Block components inside list items aren't supported. Components inside embeds (`![[note]]`) aren't rendered.
- Component state is in memory only (not written back to the note).
- Only tested on desktop.

## Development

```sh
npm install
npm test          # parser (diffed against the real Comark parser) + DOM tests
npm run build     # writes main.js and test-vault/.obsidian/plugins/comark/
e2e/launch.sh     # isolated Obsidian (own user-data dir) on CDP port 9333 with test-vault
e2e/reload.sh     # rebuild + reload the plugin there
node e2e/cdp.mjs eval "$(cat e2e/scenarios.js)"   # end-to-end checks
```

To install in a vault, build, then copy (or symlink) `main.js`, `manifest.json` and `styles.css` to
`<vault>/.obsidian/plugins/comark/` and enable **Comark** under Community plugins.
With the [Hot Reload](https://github.com/pjeby/hot-reload) plugin, symlink the whole repo there
instead: the `.hotreload` file makes it reload on every `npm run dev` rebuild.
