// project gallery: the small server behind the guest book.
// Everything else on the site is plain files; only addresses starting with /api/ come here.
//   GET  /api/guestbook            approved notes, newest first
//   POST /api/guestbook            sign (the note waits for approval)
//   GET  /api/guestbook/pending    waiting notes      (needs the ADMIN_KEY password)
//   POST /api/guestbook/review     approve or delete  (needs the ADMIN_KEY password)
//   POST /api/subscribe            join the email list (saved here, and passed to Kit when KIT_FORM_ID is set)
//   GET  /api/subscribers          the email list as a spreadsheet file (needs the ADMIN_KEY password)

const BLOCKED = [
  "fuck", "shit", "bitch", "cunt", "asshole", "dick", "pussy", "whore", "slut", "bastard",
  "nigger", "nigga", "faggot", "fag", "retard", "kike", "spic", "chink", "tranny", "dyke",
  "porn", "viagra", "casino", "crypto", "bitcoin", "onlyfans", "http://", "https://", "www."
];

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

function blocked(text) {
  const t = (text || "").toLowerCase();
  const squashed = t.replace(/[^a-z0-9:/.]+/g, "");
  return BLOCKED.some(w => t.includes(w) || squashed.includes(w.replace(/[^a-z0-9:/.]/g, "")));
}

async function ready(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, place TEXT, note TEXT NOT NULL, mark TEXT, strokes TEXT,
    created INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0, who TEXT)`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE, source TEXT, created INTEGER NOT NULL, who TEXT, kit TEXT)`).run();
}

async function hash(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, "0")).join("");
}

// spaces before or after the password (easy to paste in by accident, in Cloudflare or on the page) don't count
const isAdmin = (req, env) => !!env.ADMIN_KEY && String(env.ADMIN_KEY).trim() !== "" && (req.headers.get("x-admin-key") || "").trim() === String(env.ADMIN_KEY).trim();

// what to answer when the password check fails: no password saved in Cloudflare, or a wrong one
const refuse = env => String(env.ADMIN_KEY || "").trim() === ""
  ? json({ error: "no password is set in Cloudflare (ADMIN_KEY)" }, 503) : json({ error: "wrong password" }, 401);

const clean = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    if (!env.DB) return json({ error: "the guest book database isn't connected" }, 503);
    await ready(env);

    if (url.pathname === "/api/guestbook" && req.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, name, place, note, mark, strokes, created FROM notes WHERE approved = 1 ORDER BY created DESC LIMIT 300").all();
      return json(results.map(r => ({ ...r, strokes: r.strokes ? JSON.parse(r.strokes) : [] })));
    }

    if (url.pathname === "/api/guestbook" && req.method === "POST") {
      const raw = await req.text();
      if (raw.length > 120000) return json({ error: "that signature is too long" }, 413);
      let b; try { b = JSON.parse(raw); } catch (e) { return json({ error: "bad request" }, 400); }
      const name = clean(b.name, 60), place = clean(b.place, 60), note = clean(b.note, 300), mark = clean(b.mark, 20);
      if (!name || !note) return json({ error: "add your name and a note to sign" }, 400);
      if (blocked(`${name} ${place} ${note}`)) return json({ error: "please keep the guest book kind; edit your note and try again" }, 422);
      let strokes = Array.isArray(b.strokes) ? b.strokes.slice(0, 80).map(st => (Array.isArray(st) ? st.slice(0, 600) : [])
        .map(p => [Math.round(Number(p[0]) || 0), Math.round(Number(p[1]) || 0)])) : [];
      // one signature per visitor per minute
      const who = await hash((req.headers.get("cf-connecting-ip") || "") + (env.ADMIN_KEY || "pg"));
      const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM notes WHERE who = ? AND created > ?").bind(who, Date.now() - 60000).first();
      if (recent && recent.n > 0) return json({ error: "thank you! please wait a minute before signing again" }, 429);
      await env.DB.prepare("INSERT INTO notes (name, place, note, mark, strokes, created, approved, who) VALUES (?, ?, ?, ?, ?, ?, 0, ?)")
        .bind(name, place, note, mark, JSON.stringify(strokes), Date.now(), who).run();
      return json({ ok: true });
    }

    if (url.pathname === "/api/guestbook/pending" && req.method === "GET") {
      if (!isAdmin(req, env)) return refuse(env);
      const { results } = await env.DB.prepare(
        "SELECT id, name, place, note, mark, strokes, created FROM notes WHERE approved = 0 ORDER BY created ASC LIMIT 200").all();
      return json(results.map(r => ({ ...r, strokes: r.strokes ? JSON.parse(r.strokes) : [] })));
    }

    if (url.pathname === "/api/guestbook/review" && req.method === "POST") {
      if (!isAdmin(req, env)) return refuse(env);
      const b = await req.json().catch(() => ({}));
      const id = Number(b.id);
      if (!id) return json({ error: "which note?" }, 400);
      if (b.action === "approve") await env.DB.prepare("UPDATE notes SET approved = 1 WHERE id = ?").bind(id).run();
      else if (b.action === "delete") await env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(id).run();
      else return json({ error: "approve or delete?" }, 400);
      return json({ ok: true });
    }

    if (url.pathname === "/api/subscribe" && req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      const email = clean(b.email, 200).toLowerCase(), source = clean(b.source, 30);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "please check your email address" }, 400);
      const who = await hash((req.headers.get("cf-connecting-ip") || "") + (env.ADMIN_KEY || "pg"));
      const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE who = ? AND created > ?").bind(who, Date.now() - 60000).first();
      if (recent && recent.n > 4) return json({ error: "please wait a minute and try again" }, 429);
      // also hand it to Kit, if the Kit form's number is set (Kit then sends its confirmation email)
      let kit = "";
      if (env.KIT_FORM_ID) {
        try {
          const r = await fetch(`https://app.kit.com/forms/${env.KIT_FORM_ID}/subscriptions`, { method: "POST", body: new URLSearchParams({ email_address: email }) });
          kit = r.ok ? "sent" : "kit " + r.status;
        } catch (e) { kit = "kit unreachable"; }
      }
      await env.DB.prepare("INSERT INTO subscribers (email, source, created, who, kit) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING")
        .bind(email, source, Date.now(), who, kit).run();
      return json({ ok: true });
    }

    if (url.pathname === "/api/subscribers" && req.method === "GET") {
      if (!isAdmin(req, env)) return refuse(env);
      const { results } = await env.DB.prepare("SELECT email, source, created, kit FROM subscribers ORDER BY created ASC").all();
      const csv = "email,signed up from,date,sent to kit\n" + results.map(r =>
        [r.email, r.source || "", new Date(r.created).toISOString().slice(0, 10), r.kit || ""].map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
      return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
        "content-disposition": `attachment; filename="project-gallery-email-list.csv"` } });
    }

    return json({ error: "not found" }, 404);
  }
};
