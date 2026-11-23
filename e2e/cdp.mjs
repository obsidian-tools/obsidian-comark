// Tiny Chrome DevTools Protocol client for driving a test Obsidian instance.
// Usage: node e2e/cdp.mjs eval '<js expression>'   |   node e2e/cdp.mjs shot out.png
const PORT = process.env.CDP_PORT ?? "9333";

async function connect() {
	const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
	const page = targets.find((t) => t.type === "page" && t.url.startsWith("app://obsidian.md"));
	const ws = new WebSocket(page.webSocketDebuggerUrl);
	await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
	let id = 0;
	const pending = new Map();
	ws.onmessage = (e) => {
		const msg = JSON.parse(e.data);
		if (msg.id && pending.has(msg.id)) {
			pending.get(msg.id)(msg);
			pending.delete(msg.id);
		}
	};
	const send = (method, params = {}) =>
		new Promise((r) => {
			const n = ++id;
			pending.set(n, r);
			ws.send(JSON.stringify({ id: n, method, params }));
		});
	return { send, close: () => ws.close() };
}

const [cmd, arg] = process.argv.slice(2);
const c = await connect();
if (cmd === "eval") {
	const res = await c.send("Runtime.evaluate", { expression: `(async () => { ${arg} })()`, awaitPromise: true, returnByValue: true });
	const r = res.result;
	if (r.exceptionDetails) console.error("EXCEPTION", r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
	else console.log(typeof r.result.value === "string" ? r.result.value : JSON.stringify(r.result.value, null, 1));
} else if (cmd === "shot") {
	const res = await c.send("Page.captureScreenshot", { format: "png" });
	const { writeFileSync } = await import("node:fs");
	writeFileSync(arg, Buffer.from(res.result.data, "base64"));
	console.log("saved", arg);
}
c.close();
