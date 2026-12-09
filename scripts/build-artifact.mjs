// Turn dist-artifact/ into one self-contained page for the claude.ai Artifact host.
// The host adds <!doctype>, <html>, <head> and <body>, so the output is the page content only.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const dir = "dist-artifact";
const html = readFileSync(`${dir}/index.html`, "utf8");
const css = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/g)].map(m => readFileSync(`${dir}/${m[1]}`, "utf8")).join("\n");
const js = [...html.matchAll(/<script type="module"[^>]*src="\/([^"]+)"[^>]*><\/script>/g)].map(m => readFileSync(`${dir}/${m[1]}`, "utf8")).join("\n");
const body = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"))
  .replace(/<script type="module"[^>]*><\/script>/g, "").trim();
if (/supabase/i.test(js)) throw new Error("Supabase code leaked into the artifact build");

const out = `<title>Matcha Booth POS</title>
<meta name="claude:viewport-fit-sides" content="cover">
<meta name="theme-color" content="#4f7a2c">
<style>
${css}
</style>
${body}
<script type="module">
${js.replace(/<\/script/gi, "<\\/script")}
</script>
`;
mkdirSync("artifact", { recursive: true });
writeFileSync("artifact/matcha-pos.html", out);
console.log(`artifact/matcha-pos.html  ${(out.length / 1024).toFixed(1)} KB`);
