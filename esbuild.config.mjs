import esbuild from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

const prod = process.argv[2] === "production";
const outdir = "test-vault/.obsidian/plugins/comark";
mkdirSync(outdir, { recursive: true });

const copyStatic = {
  name: "copy-static",
  setup(build) {
    build.onEnd(() => {
      for (const f of ["manifest.json", "styles.css"]) cpSync(f, `${outdir}/${f}`);
      cpSync(`${outdir}/main.js`, "main.js");
    });
  },
};

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
  ],
  format: "cjs",
  target: "es2022",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: `${outdir}/main.js`,
  plugins: [copyStatic],
});

if (prod) {
  await ctx.rebuild();
  await ctx.dispose();
} else {
  await ctx.watch();
}
