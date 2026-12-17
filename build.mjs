// Builds the site into docs/ (what GitHub Pages serves) and a one-file preview.
import { build } from "esbuild";
import fs from "node:fs";
import crypto from "node:crypto";

// Lock the starting reviews with the access key before they go into the public site files.
// The locked copy is saved as src/seed.locked.json so the site can be rebuilt later without the originals.
const havePlain = fs.existsSync("src/seed.json") && fs.existsSync(".tracker-key");
if (havePlain) {
  const key = fs.readFileSync(".tracker-key", "utf8").trim();
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), rounds = 300000;
  const c = crypto.createCipheriv("aes-256-gcm", crypto.pbkdf2Sync(key, salt, rounds, 32, "sha256"), iv);
  const body = Buffer.concat([c.update(fs.readFileSync("src/seed.json")), c.final(), c.getAuthTag()]);
  fs.writeFileSync("src/seed.locked.json", JSON.stringify({ locked: body.toString("base64"), salt: salt.toString("base64"), iv: iv.toString("base64"), rounds }));
}
const lockSeed = {
  name: "lock-seed",
  setup(b) {
    b.onResolve({ filter: /seed\.json$/ }, () => ({ path: fs.realpathSync("src/seed.locked.json") }));
  },
};
const opts = { entryPoints: ["src/app.js"], bundle: true, minify: true, format: "iife", target: "safari15", legalComments: "none" };

await build({ ...opts, outfile: "docs/app.js", plugins: [lockSeed] });
const open = havePlain ? await build({ ...opts, write: false }) : null;
const html = fs.readFileSync("src/index.html", "utf8");
const css = fs.readFileSync("src/style.css", "utf8");
fs.copyFileSync("src/style.css", "docs/style.css");
if (!fs.existsSync("docs/firebase-config.js")) fs.copyFileSync("src/firebase-config.js", "docs/firebase-config.js");
const v = Date.now();
fs.writeFileSync("docs/index.html", html
  .replace("<!--HEAD-->", `<link rel="apple-touch-icon" href="icon-180.png">\n<link rel="icon" href="icon-180.png">\n<link rel="stylesheet" href="style.css?v=${v}">`)
  .replace("<!--SCRIPTS-->", `<script src="firebase-config.js?v=${v}"></script>\n<script src="app.js?v=${v}"></script>`));
const js = open ? open.outputFiles[0].text.replace(/<\/script/gi, "<\\/script") : "";
if (open) fs.writeFileSync("preview.html", html
  .replace("<!--HEAD-->", () => `<style>${css}</style>`)
  .replace("<!--SCRIPTS-->", () => `<script>${js}</script>`));
console.log("built", (js.length / 1024).toFixed(0) + " KB");
