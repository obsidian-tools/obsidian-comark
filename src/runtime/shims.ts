import * as preact from "preact";
import * as hooks from "preact/hooks";
import * as signals from "@preact/signals";
import htm from "htm";
import * as htmPreact from "htm/preact";
import * as comark from "./context";

/**
 * Component modules are loaded from blob: URLs, so bare imports like `preact/hooks`
 * can't be resolved by the browser. We expose the plugin's own copies (one Preact
 * instance for everyone) as tiny re-export modules and rewrite specifiers to them.
 */
type ModuleRecord = Record<string, unknown>;
const MODULES: Record<string, ModuleRecord> = {
	preact,
	"preact/hooks": hooks,
	"@preact/signals": signals,
	htm: { default: htm },
	"htm/preact": htmPreact,
	comark,
};

const GLOBAL_KEY = "__comarkShims";
let urls: Record<string, string> | null = null;
const IDENT = /^[A-Za-z_$][\w$]*$/;

export function shimUrls(): Record<string, string> {
	if (urls) return urls;
	Reflect.set(globalThis, GLOBAL_KEY, MODULES);
	urls = {};
	for (const [spec, mod] of Object.entries(MODULES)) {
		const names = Object.keys(mod).filter((k) => k !== "default" && IDENT.test(k));
		const src = [
			`const m = globalThis.${GLOBAL_KEY}[${JSON.stringify(spec)}];`,
			names.length ? `export const { ${names.join(", ")} } = m;` : "",
			`export default ("default" in m ? m.default : m);`,
		].join("\n");
		urls[spec] = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
	}
	return urls;
}

export function revokeShims(): void {
	if (!urls) return;
	for (const u of Object.values(urls)) URL.revokeObjectURL(u);
	urls = null;
}
