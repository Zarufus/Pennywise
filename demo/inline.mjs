// Fügt das gebaute JS und CSS in index.html ein → eine Datei ohne externe Abhängigkeiten.
import fs from "node:fs";
import path from "node:path";
const dir = path.resolve("dist/demo");
let html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
html = html.replace(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/, (_, f) => "");
const js = fs.readdirSync(path.join(dir, "assets")).filter((f) => f.endsWith(".js"));
const css = fs.readdirSync(path.join(dir, "assets")).filter((f) => f.endsWith(".css"));
html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/assets\/[^"]+\.css">/, "");
const style = css.map((f) => `<style>${fs.readFileSync(path.join(dir, "assets", f), "utf8")}</style>`).join("");
const script = js.map((f) => `<script type="module">${fs.readFileSync(path.join(dir, "assets", f), "utf8").replace(/<\/script/g, "<\\/script")}</script>`).join("");
html = html.replace("</head>", `${style}</head>`).replace("</body>", `${script}</body>`);
if (/src="\.\/assets|href="\.\/assets/.test(html)) throw new Error("Nicht alle Assets eingebettet");
fs.writeFileSync(path.join(dir, "pennywise-demo.html"), html);
console.log("Demo erstellt:", path.join(dir, "pennywise-demo.html"), `${Math.round(html.length / 1024)} KB`);
