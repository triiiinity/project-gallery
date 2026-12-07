// Quick check of the guest-book review server: how it answers a wrong password, and whether the rest works. Runs on GitHub.
import { writeFileSync } from "node:fs";
const log = [];
for (const [path, opt] of [["/api/guestbook/pending", { headers: { "x-admin-key": "definitely-wrong" } }], ["/api/guestbook/pending", {}], ["/api/guestbook", {}], ["/api/subscribers", { headers: { "x-admin-key": "definitely-wrong" } }]]) {
  try { const r = await fetch("https://project-gallery.com" + path + "?t=" + Date.now(), { ...opt, headers: { ...(opt.headers || {}), "user-agent": "Mozilla/5.0" } });
    log.push(`${path} ${opt.headers ? "(wrong password)" : ""}: ${r.status} ${(await r.text()).slice(0, 160)}`); }
  catch (e) { log.push(`${path}: ${e.message}`); }
}
writeFileSync("scripts/check-images.log", log.join("\n") + "\n"); console.log(log.join("\n"));
