---
author: Ada Lovelace
level: 3
tags: [demo]
---

# Comark demo {#top .demo-heading}

Regular Obsidian syntax keeps working: [[Other note]], ==highlight==, #real-tag, and callouts.

> [!tip] Obsidian callout
> Still a normal callout.

## Block components

::card{title="My Card" variant="accent" collapsible}
Card content with **Markdown**, a [[Other note|wikilink]] and a list:

- one (live)
- two (edited)

#footer
Written by :badge[Ada]{color="green"}
::

::card
```yaml [props]
title: Typed props from YAML
variant: default
```
Nested component inside:

:::counter{start=3 label="Cups of coffee"}
:::
::

::note-box{title="HTML template component"}
This one is an `.html` file with a `<slot>`.
::

## Fallbacks

::tip
No `tip.js` exists, so this renders as an Obsidian callout.
::

::callout{color="warning" title="Careful"}
Comark-style callout with a color.
::

::details
#summary
Click to expand
#default
Native `<details>` element.
::

::mystery{foo="bar"}
#header
Unknown components show their structure.

#default
Body text.
::

## Inline syntax

Inline component :badge[New]{color="red"} and one with bound props :badge{:label="frontmatter.author"}.

This is [highlighted text]{style="background: var(--text-highlight-bg)"} and [**bold** inside]{.cls data-x="1"}.

**Bold with class**{.important} and [link](https://comark.dev){target="_blank"} and `code`{.lang-js}.

A paragraph with attributes {style="color: var(--text-accent)"}

- list item with attrs {data-item="1"}
- plain item

Not components: time 10:30, https://example.com, ratio a:b, and `::code`.

```md
::card
inside a code block, untouched
::
```
