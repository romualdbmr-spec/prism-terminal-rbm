// PRISM Terminal v1.6.1 — tests de la synchro Cloud (audit Victor R1, R2, R3, R6)
// Environnement simulé (localStorage + fetch factices), aucun appel réseau réel, clé de test fictive.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "../cloud_sync_v140.js"), "utf8");
const TEST_KEY = "cle-de-test-fictive-0123456789-abcdef";

function makeEnv(opts) {
  const o = opts || {};
  const store = new Map(Object.entries(o.storage || {}));
  store.set("prism_cloud_sync_key_v1", TEST_KEY);
  const cloud = { positions: new Map(Object.entries(o.positions || {})), journal: (o.journal || []).slice(), failStatus: Boolean(o.failStatus), calls: [] };
  const listeners = {};
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const document = {
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    getElementById: () => null,
    createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {} }),
  };
  const fetch = async (url, init) => {
    const fn = String(url).split("/rpc/")[1];
    const body = JSON.parse(init.body);
    cloud.calls.push(fn);
    const ok = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
    const now = () => new Date().toISOString();
    if (fn === "prism_list_positions") return ok(Array.from(cloud.positions.values()));
    if (fn === "prism_upsert_position") {
      const row = { inst_id: body.p_inst_id, side: body.p_side, entry: body.p_entry, stop: body.p_stop, tp: body.p_tp, margin: body.p_margin, leverage: body.p_leverage, liq: body.p_liq, tf: body.p_tf, payload: {}, updated_at: now() };
      cloud.positions.set(body.p_inst_id, row);
      return ok([row]);
    }
    if (fn === "prism_delete_position") {
      const had = cloud.positions.delete(body.p_inst_id);
      return ok(had);
    }
    if (fn === "prism_list_journal") return ok(cloud.journal);
    if (fn === "prism_upsert_journal_entry") {
      if (cloud.failStatus) return { ok: false, status: 503, text: async () => JSON.stringify({ message: "indisponible" }) };
      const idx = cloud.journal.findIndex((r) => r.client_entry_id === body.p_client_entry_id);
      const row = Object.assign({}, idx >= 0 ? cloud.journal[idx] : { id: "cloud-" + body.p_client_entry_id, client_entry_id: body.p_client_entry_id, created_at: now() }, {
        status: body.p_status || "ouvert", updated_at: now(), payload: body.p_payload || {}, inst_id: body.p_inst_id, reason: body.p_reason,
      });
      if (idx >= 0) cloud.journal[idx] = row; else cloud.journal.push(row);
      return ok([row]);
    }
    return { ok: false, status: 404, text: async () => "{}" };
  };
  const window = { addEventListener() {}, dispatchEvent() {}, history: {}, location: { hash: "", pathname: "/", search: "" } };
  const ctx = { window, document, localStorage, fetch, console, CustomEvent: function () {}, Intl, setTimeout, clearTimeout, TextDecoder, URL };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const api = window.PrismCloudSync;
  return {
    api, window, cloud, store,
    local: () => JSON.parse(store.get("prism_v03_positions") || "{}"),
    setLocal: (m) => store.set("prism_v03_positions", JSON.stringify(m)),
    journal: () => JSON.parse(store.get("prism_v02_journal") || "[]"),
    tombs: () => JSON.parse(store.get("prism_v03_pos_deleted") || "{}"),
  };
}

const P = (entry, extra) => Object.assign({ side: "LONG", entry, stop: entry * 0.95, tp: null, margin: 100, leverage: 1, liq: null, tf: "15m" }, extra || {});
const remote = (inst, entry, updatedAt, extra) => Object.assign({ inst_id: inst, updated_at: updatedAt }, P(entry, extra));

test("R1 : alias window.PRISMCloudSync exposé, deletePosition supprime local + cloud et pose un tombstone", async () => {
  const env = makeEnv({ storage: { prism_v03_positions: JSON.stringify({ "ENA-USDT-SWAP": P(1) }) }, positions: { "ENA-USDT-SWAP": remote("ENA-USDT-SWAP", 1, "2026-12-23T10:00:00Z") } });
  assert.equal(env.window.PRISMCloudSync, env.api);
  await env.api.deletePosition("ENA-USDT-SWAP");
  assert.equal(env.local()["ENA-USDT-SWAP"], undefined);
  assert.equal(env.cloud.positions.has("ENA-USDT-SWAP"), false);
  assert.ok(env.tombs()["ENA-USDT-SWAP"]);
});

test("R1 : position clôturée localement (tombstone) encore présente dans le cloud n'est pas réimportée, et la suppression cloud est retentée", async () => {
  const env = makeEnv({
    storage: { prism_v03_positions: "{}", prism_v03_pos_deleted: JSON.stringify({ "SOL-USDT-SWAP": "2026-12-23T12:00:00.000Z" }) },
    positions: { "SOL-USDT-SWAP": remote("SOL-USDT-SWAP", 100, "2026-12-23T10:00:00Z") },
  });
  await env.api.syncPositionsNow();
  assert.equal(env.local()["SOL-USDT-SWAP"], undefined);
  assert.equal(env.cloud.positions.has("SOL-USDT-SWAP"), false);
});

test("R1 : une position recréée dans le cloud APRÈS la suppression locale est réimportée", async () => {
  const env = makeEnv({
    storage: { prism_v03_positions: "{}", prism_v03_pos_deleted: JSON.stringify({ "SOL-USDT-SWAP": "2026-12-23T12:00:00.000Z" }) },
    positions: { "SOL-USDT-SWAP": remote("SOL-USDT-SWAP", 100, "2026-12-23T13:00:00Z") },
  });
  await env.api.syncPositionsNow();
  assert.ok(env.local()["SOL-USDT-SWAP"]);
  assert.equal(env.tombs()["SOL-USDT-SWAP"], undefined);
});

test("R2 : une position déjà synchronisée puis supprimée sur un autre appareil est supprimée en local (pas renvoyée au cloud)", async () => {
  const env = makeEnv({
    storage: {
      prism_v03_positions: JSON.stringify({ "XRP-USDT-SWAP": P(2), "ENA-USDT-SWAP": P(1) }),
      prism_v03_pos_synced_ids: JSON.stringify(["ENA-USDT-SWAP", "XRP-USDT-SWAP"]),
    },
    positions: { "ENA-USDT-SWAP": remote("ENA-USDT-SWAP", 1, "2026-12-23T10:00:00Z") },
  });
  const r = await env.api.syncPositionsNow();
  assert.equal(env.local()["XRP-USDT-SWAP"], undefined);
  assert.equal(env.cloud.positions.has("XRP-USDT-SWAP"), false);
  assert.equal(r.removedLocal, 1);
  assert.ok(env.local()["ENA-USDT-SWAP"]);
});

test("R2 : une position locale jamais synchronisée est bien envoyée au cloud", async () => {
  const env = makeEnv({ storage: { prism_v03_positions: JSON.stringify({ "BTC-USDT-SWAP": P(50000) }) } });
  await env.api.syncPositionsNow();
  assert.equal(env.cloud.positions.has("BTC-USDT-SWAP"), true);
  assert.deepEqual(JSON.parse(env.store.get("prism_v03_pos_synced_ids")), ["BTC-USDT-SWAP"]);
});

test("R2 : conflit — la version locale plus récente est poussée, la version cloud plus récente est reprise", async () => {
  const env = makeEnv({
    storage: {
      prism_v03_positions: JSON.stringify({
        "ENA-USDT-SWAP": P(1.5, { updatedAt: "2026-12-23T15:00:00Z" }),
        "SOL-USDT-SWAP": P(90, { updatedAt: "2026-12-23T09:00:00Z" }),
      }),
    },
    positions: {
      "ENA-USDT-SWAP": remote("ENA-USDT-SWAP", 1.2, "2026-12-23T10:00:00Z"),
      "SOL-USDT-SWAP": remote("SOL-USDT-SWAP", 95, "2026-12-23T10:00:00Z"),
    },
  });
  await env.api.syncPositionsNow();
  assert.equal(env.local()["ENA-USDT-SWAP"].entry, 1.5);
  assert.equal(env.cloud.positions.get("ENA-USDT-SWAP").entry, 1.5);
  assert.equal(env.local()["SOL-USDT-SWAP"].entry, 95);
});

test("R2 : markPositionSaved horodate la position et lève le tombstone", () => {
  const env = makeEnv({ storage: { prism_v03_positions: JSON.stringify({ "ENA-USDT-SWAP": P(1) }), prism_v03_pos_deleted: JSON.stringify({ "ENA-USDT-SWAP": "2026-12-23T12:00:00Z" }) } });
  env.api.markPositionSaved("ENA-USDT-SWAP");
  assert.equal(env.tombs()["ENA-USDT-SWAP"], undefined);
  assert.ok(Date.parse(env.local()["ENA-USDT-SWAP"].updatedAt) > 0);
});

test("R3 : le statut distant est repris quand aucune modification locale n'est en attente", async () => {
  const env = makeEnv({
    storage: { prism_v02_journal: JSON.stringify([{ id: "j1", cloudId: "c1", reason: "note", status: "ouvert", ts: 1 }]) },
    journal: [{ id: "c1", client_entry_id: "j1", status: "cloture", updated_at: "2026-12-23T10:00:00Z", created_at: "2026-12-22T10:00:00Z", reason: "note", payload: {} }],
  });
  await env.api.pullFromCloud(200);
  assert.equal(env.journal()[0].status, "cloture");
});

test("R3 : échec d'envoi du statut → pendingStatusSync, puis retry automatique au syncNow suivant", async () => {
  const env = makeEnv({
    failStatus: true,
    storage: { prism_v02_journal: JSON.stringify([{ id: "j1", cloudId: "c1", reason: "note", status: "ouvert", ts: 1 }]) },
    journal: [{ id: "c1", client_entry_id: "j1", status: "ouvert", updated_at: "2026-12-23T10:00:00Z", created_at: "2026-12-22T10:00:00Z", reason: "note", payload: {} }],
  });
  const r = await env.api.updateJournalStatus("j1", "cloture");
  assert.equal(r.cloud, false);
  assert.equal(env.journal()[0].pendingStatusSync, true);
  await env.api.syncNow();
  assert.equal(env.journal()[0].status, "cloture", "le statut local en attente ne doit pas être écrasé par un cloud plus ancien");
  assert.equal(env.journal()[0].pendingStatusSync, true);
  env.cloud.failStatus = false;
  await env.api.syncNow();
  assert.equal(env.cloud.journal[0].status, "cloture");
  assert.equal(env.journal()[0].pendingStatusSync, undefined);
  assert.equal(env.journal()[0].status, "cloture");
});

test("R3 : une modification distante plus récente que le statut local en attente fait foi", async () => {
  const env = makeEnv({
    storage: { prism_v02_journal: JSON.stringify([{ id: "j1", cloudId: "c1", reason: "note", status: "cloture", statusUpdatedAt: "2026-12-23T10:00:00Z", pendingStatusSync: true, ts: 1 }]) },
    journal: [{ id: "c1", client_entry_id: "j1", status: "ouvert", updated_at: "2026-12-23T11:00:00Z", created_at: "2026-12-22T10:00:00Z", reason: "note", payload: {} }],
  });
  await env.api.pullFromCloud(200);
  assert.equal(env.journal()[0].status, "ouvert");
  assert.equal(env.journal()[0].pendingStatusSync, undefined);
});

test("R6 : indicateur d'entropie discret, sans bloquer une clé valide ≥ 24 caractères", () => {
  const env = makeEnv();
  assert.equal(env.api.estimateSyncKeyStrength("aaaaaaaaaaaaaaaaaaaaaaaaaa").weak, true);
  assert.equal(env.api.estimateSyncKeyStrength("Xk9#mQ2$vL7pR4@wZ8nT1&bY6c").weak, false);
  assert.equal(env.api.setSyncKey("aaaaaaaaaaaaaaaaaaaaaaaa"), true);
});

// ---------------------------------------------------------------------------
// v1.6.2 — correctifs finaux demandés par Victor (R3 ordre de synchro, R2 1er passage + imports)
const iso = (deltaMs) => new Date(Date.now() + deltaMs).toISOString();

test("R3 (syncNow) : un statut local en attente plus ancien (cloture, -1 h) n'écrase pas un statut distant plus récent (ouvert, -1 min)", async () => {
  const env = makeEnv({
    storage: { prism_v02_journal: JSON.stringify([{ id: "j1", cloudId: "c1", reason: "note", status: "cloture", statusUpdatedAt: iso(-3600e3), pendingStatusSync: true, ts: 1 }]) },
    journal: [{ id: "c1", client_entry_id: "j1", status: "ouvert", updated_at: iso(-60e3), created_at: "2026-12-22T10:00:00Z", reason: "note", payload: {} }],
  });
  await env.api.syncNow();
  assert.equal(env.cloud.journal[0].status, "ouvert", "le cloud doit rester ouvert");
  assert.equal(env.journal()[0].status, "ouvert", "le local doit reprendre ouvert");
  assert.equal(env.journal()[0].pendingStatusSync, undefined, "pendingStatusSync doit être effacé");
  assert.equal(env.cloud.calls.includes("prism_upsert_journal_entry"), false, "aucun statut en attente ne doit être poussé");
});

test("R3 (syncNow) : un statut local en attente plus récent que le distant est bien poussé", async () => {
  const env = makeEnv({
    storage: { prism_v02_journal: JSON.stringify([{ id: "j1", cloudId: "c1", reason: "note", status: "cloture", statusUpdatedAt: iso(-60e3), pendingStatusSync: true, ts: 1 }]) },
    journal: [{ id: "c1", client_entry_id: "j1", status: "ouvert", updated_at: iso(-3600e3), created_at: "2026-12-22T10:00:00Z", reason: "note", payload: {} }],
  });
  await env.api.syncNow();
  assert.equal(env.cloud.journal[0].status, "cloture");
  assert.equal(env.journal()[0].status, "cloture");
  assert.equal(env.journal()[0].pendingStatusSync, undefined);
});

test("R2 : 1er passage post-upgrade — position héritée sans updatedAt absente d'un cloud peuplé n'est pas renvoyée (le cloud fait foi)", async () => {
  const env = makeEnv({
    storage: { prism_v03_positions: JSON.stringify({ "ENA-USDT-SWAP": P(1), "XRP-USDT-SWAP": P(2) }) },
    positions: { "ENA-USDT-SWAP": remote("ENA-USDT-SWAP", 1, "2026-12-23T10:00:00Z") },
  });
  assert.equal(env.store.has("prism_v03_pos_synced_ids"), false);
  await env.api.syncPositionsNow();
  assert.equal(env.cloud.positions.has("XRP-USDT-SWAP"), false, "XRP supprimée ailleurs ne doit pas ressusciter");
  assert.equal(env.local()["XRP-USDT-SWAP"], undefined);
  assert.ok(env.local()["ENA-USDT-SWAP"]);
  assert.deepEqual(JSON.parse(env.store.get("prism_v03_pos_synced_ids")), ["ENA-USDT-SWAP"]);
});

test("R2 : 1er passage post-upgrade — position locale horodatée absente du cloud est poussée ; cloud vide → positions héritées poussées", async () => {
  const env = makeEnv({
    storage: { prism_v03_positions: JSON.stringify({ "ENA-USDT-SWAP": P(1), "BTC-USDT-SWAP": P(50000, { updatedAt: "2026-12-23T15:00:00Z" }) }) },
    positions: { "ENA-USDT-SWAP": remote("ENA-USDT-SWAP", 1, "2026-12-23T10:00:00Z") },
  });
  await env.api.syncPositionsNow();
  assert.equal(env.cloud.positions.has("BTC-USDT-SWAP"), true);
  assert.ok(env.local()["BTC-USDT-SWAP"]);

  const env2 = makeEnv({ storage: { prism_v03_positions: JSON.stringify({ "SOL-USDT-SWAP": P(100) }) }, positions: {} });
  await env2.api.syncPositionsNow();
  assert.equal(env2.cloud.positions.has("SOL-USDT-SWAP"), true, "cloud vide : la position héritée est poussée normalement");
});

test("R2 : après le 1er passage (synced_ids initialisé à []), une nouvelle position locale sans updatedAt est poussée normalement", async () => {
  const env = makeEnv({
    storage: { prism_v03_positions: JSON.stringify({ "ENA-USDT-SWAP": P(1), "SOL-USDT-SWAP": P(100) }), prism_v03_pos_synced_ids: "[]" },
    positions: { "ENA-USDT-SWAP": remote("ENA-USDT-SWAP", 1, "2026-12-23T10:00:00Z") },
  });
  await env.api.syncPositionsNow();
  assert.equal(env.cloud.positions.has("SOL-USDT-SWAP"), true);
});

test("R2 : markPositionsImported horodate les positions importées et lève leurs tombstones", async () => {
  const env = makeEnv({
    storage: {
      prism_v03_positions: JSON.stringify({ "ENA-USDT-SWAP": P(1), "SOL-USDT-SWAP": P(100, { updatedAt: "2026-12-20T10:00:00Z" }) }),
      prism_v03_pos_deleted: JSON.stringify({ "SOL-USDT-SWAP": iso(-3600e3) }),
      prism_v03_pos_synced_ids: JSON.stringify(["ENA-USDT-SWAP"]),
    },
    positions: { "ENA-USDT-SWAP": remote("ENA-USDT-SWAP", 1, "2026-12-23T10:00:00Z") },
  });
  assert.equal(env.api.markPositionsImported(["SOL-USDT-SWAP"]), 1);
  assert.equal(env.tombs()["SOL-USDT-SWAP"], undefined);
  assert.ok(Date.parse(env.local()["SOL-USDT-SWAP"].updatedAt) > Date.now() - 60e3);
  await env.api.syncPositionsNow();
  assert.equal(env.cloud.positions.has("SOL-USDT-SWAP"), true, "la position importée doit être synchronisée");
  assert.ok(env.local()["SOL-USDT-SWAP"]);
});

test("R2 : l'import backup JSON et l'import #sync= appellent l'horodatage des positions importées", () => {
  const app = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
  const backupStart = app.indexOf("function importBackupText(");
  const backupBody = app.slice(backupStart, app.indexOf("\n  }\n", backupStart) + 4);
  assert.match(backupBody, /markPositionsImported\(Object\.keys\(getSavedPositions\(\)\)\)/);
  const syncStart = app.indexOf("function applySyncData(");
  const syncBody = app.slice(syncStart, app.indexOf("function importSyncFromHash("));
  assert.match(syncBody, /markPositionsImported\(Object\.keys\(data\.positions\)\)/);
});
