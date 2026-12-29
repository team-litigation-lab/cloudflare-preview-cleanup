// Deletes branch previews nobody has deployed to lately, across every Worker in the Cloudflare account.
// Each preview of an app with a Durable Object uses one of the account's 500 storage slots; when they run
// out, no app that needs a new slot can deploy. Live Workers are never touched: only the previews API is used.
import { pathToFileURL } from "node:url";

const DAY = 86_400_000;

export async function cleanup({ account, token, days = 14, dryRun = true, now = Date.now(), fetch = globalThis.fetch, log = console.log, pause = ms => new Promise(r => setTimeout(r, ms)) }) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/workers`;
  async function api(path, method = "GET") {
    for (let i = 0; ; i++) {
      const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}` } });
      if ((r.status === 429 || (method === "GET" && r.status >= 500)) && i < 4) { await r.body?.cancel(); await pause(15_000 * (i + 1)); continue; }
      const body = await r.json().catch(() => ({}));
      if (!r.ok || body.success === false) throw new Error(`Cloudflare answered ${r.status} for ${method} ${path}: ${body.errors?.[0]?.message || "no details"}`);
      return body.result;
    }
  }
  async function list(path, size) {
    for (let page = 1, out = []; ; page++) {
      const rows = await api(`${path}?per_page=${size}&page=${page}`);
      if (!Array.isArray(rows)) throw new Error(`Cloudflare sent an unexpected answer for ${path}`);
      out = out.concat(rows);
      if (rows.length < size) return out;
    }
  }
  // A preview's own "updated_on" does not move when it is deployed again, so read its deployments.
  async function lastDeployed(p) {
    const times = (await list(`${p.path}/deployments`, 50)).map(d => Date.parse(d.created_on));
    return times.length && times.every(Number.isFinite) ? Math.max(...times) : null;
  }

  const spaces = await list("/durable_objects/namespaces", 100), previews = new Map();
  for (const n of spaces) if (n.preview?.id) {
    const p = previews.get(n.preview.id) || { worker: n.script, name: n.preview.name, slots: 0, path: `/workers/${encodeURIComponent(n.script)}/previews/${n.preview.id}` };
    p.slots++;
    previews.set(n.preview.id, p);
  }
  const queue = [...previews.values()], done = { checked: queue.length, removed: 0, slots: 0, kept: 0, unknown: 0, failed: 0 };
  const cutoff = now - days * DAY;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let p; (p = queue.shift()); ) {
      try {
        const last = await lastDeployed(p);
        if (last === null) { done.unknown++; log(`Kept, no deployment date: ${p.worker} ${p.name}`); continue; }
        if (last >= cutoff) { done.kept++; continue; }
        if (!dryRun) await api(p.path, "DELETE");
        done.removed++;
        done.slots += p.slots;
        log(`${dryRun ? "Would delete" : "Deleted"}: ${p.worker} ${p.name}, last deployed ${new Date(last).toISOString().slice(0, 10)}`);
      } catch (e) { done.failed++; log(`Skipped: ${p.worker} ${p.name}. ${e.message}`); }
    }
  }));
  log(`${dryRun ? "Trial run, nothing deleted. Would remove" : "Removed"} ${done.removed} previews and free ${done.slots} slots. Kept ${done.kept + done.unknown}, failed ${done.failed}. Slots in use before: ${spaces.length} of 500.`);
  return done;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, DRY_RUN } = process.env;
  if (!token) console.log("::warning::Preview cleanup is off. Add the CLOUDFLARE_API_TOKEN secret to this repository to turn it on.");
  else if ((await cleanup({ token, account, dryRun: DRY_RUN !== "false" })).failed) process.exitCode = 1;
}
