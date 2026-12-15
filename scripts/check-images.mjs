// Is the latest footer live? Checks project-gallery.com a few times over a few minutes. Runs on GitHub.
import { writeFileSync } from "node:fs";
const log = [];
for (let i = 0; i < 8; i++) {
  const t = await fetch("https://project-gallery.com/?t=" + Date.now(), { headers: { "user-agent": "Mozilla/5.0", "cache-control": "no-cache" } }).then(r => r.text()).catch(e => e.message);
  const live = t.includes("website made by trinity"), old = t.includes('id="footer-email"');
  log.push(`${new Date().toISOString().slice(11, 19)} new footer: ${live}, old footer: ${old}`);
  if (live) break;
  await new Promise(r => setTimeout(r, 30000));
}
writeFileSync("scripts/check-images.log", log.join("\n") + "\n"); console.log(log.join("\n"));
