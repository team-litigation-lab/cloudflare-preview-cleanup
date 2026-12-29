import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanup } from "./cleanup.js";

const NOW = Date.parse("2026-12-30T00:00:00Z"), ago = d => new Date(NOW - d * 86_400_000).toISOString();
/** previews: { id: [worker, days since each deployment] or a function returning a Response } */
function cloudflare(previews) {
  const deleted = [], ns = [{ id: "live", script: "app" }, ...Object.entries(previews).flatMap(([id, [worker, , slots = 1]]) => Array.from({ length: slots }, (_, i) => ({ id: id + i, script: worker, preview: { id, name: `claude/${id}` } })))];
  const ok = result => Response.json({ success: true, result });
  return { deleted, fetch: async (url, { method }) => {
    const u = new URL(url), page = Number(u.searchParams.get("page")), size = Number(u.searchParams.get("per_page")), cut = a => ok(a.slice((page - 1) * size, page * size));
    if (u.pathname.endsWith("/namespaces")) return cut(ns);
    const id = /previews\/([^/]+)/.exec(u.pathname)[1];
    if (method === "DELETE") { deleted.push(id); return ok(null); }
    const d = previews[id][1];
    return typeof d === "function" ? d() : cut(d.map(x => ({ created_on: ago(x) })));
  } };
}
const run = (cf, extra) => cleanup({ account: "a", token: "t", now: NOW, dryRun: false, log() {}, pause: async () => {}, fetch: cf.fetch, ...extra });

test("only previews with no recent deployment are deleted", async () => {
  const cf = cloudflare({ old: ["app", [90, 15], 2], fresh: ["app", [90, 13]], late: ["app", [...Array(60).fill(90), 1]], none: ["app", []] });
  const r = await run(cf);
  assert.deepEqual(cf.deleted, ["old"]);
  assert.deepEqual(r, { checked: 4, removed: 1, slots: 2, kept: 2, unknown: 1, failed: 0 });
});
test("a trial run deletes nothing", async () => {
  const cf = cloudflare({ old: ["app", [90]] });
  assert.equal((await run(cf, { dryRun: true })).removed, 1);
  assert.deepEqual(cf.deleted, []);
});
test("a preview whose history can't be read is kept", async () => {
  const cf = cloudflare({ broken: ["app", () => Response.json({ success: false, errors: [{ message: "no" }] }, { status: 403 })], odd: ["app", () => Response.json({ success: true, result: null })], old: ["app", [30]] });
  assert.equal((await run(cf)).failed, 2);
  assert.deepEqual(cf.deleted, ["old"]);
});
test("a refused token stops the run", async () => {
  await assert.rejects(run({ fetch: async () => Response.json({ success: false, errors: [{ message: "Invalid token" }] }, { status: 401 }) }), /401.*Invalid token/);
});
