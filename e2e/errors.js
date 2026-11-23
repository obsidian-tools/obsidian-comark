window.__errs = [];
window.addEventListener("error", e => window.__errs.push(String(e.message)));
window.addEventListener("unhandledrejection", e => window.__errs.push(String(e.reason?.stack || e.reason)));
const origErr = console.error; console.error = (...a) => { window.__errs.push(a.map(String).join(" ").slice(0, 400)); origErr(...a); };
return "ok";
