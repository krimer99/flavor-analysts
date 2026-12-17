const { chromium } = require("playwright");
(async () => {
const b = await chromium.launch();
for (const s of [180, 512]) {
  const p = await b.newPage({ viewport: { width: s, height: s } });
  await p.setContent(`<body style="margin:0;background:#0d0d0d;display:grid;place-items:center;height:100vh">
  <svg viewBox="0 0 100 100" width="${s}" height="${s}"><rect width="100" height="100" fill="#0d0d0d"/>
  <rect x="33" y="16" width="34" height="68" rx="7" fill="#d9b45a"/><rect x="38" y="11" width="24" height="7" rx="2" fill="#a8873b"/>
  <text x="50" y="62" text-anchor="middle" font-family="Arial Narrow,Arial,sans-serif" font-weight="900" font-size="30" fill="#0d0d0d">5</text></svg>`);
  await p.screenshot({ path: `docs/icon-${s}.png` });
}
await b.close();
})();
