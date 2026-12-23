/**
 * PRISM Terminal v1.4.0 — Synchronisation Cloud privée (Supabase) & Lien 1 clic (#add-journal=...)
 *
 * Sécurité :
 * - Contient uniquement l'URL publique et la clé publishable Supabase (jamais de clé service_role).
 * - La clé privée de synchronisation de l'utilisateur (min. 24 car.) n'est JAMAIS dans le code :
 *   elle est saisie une seule fois par appareil et conservée uniquement dans localStorage.
 * - Toutes les lectures/écritures passent par des RPC Postgres (prism_list_journal,
 *   prism_upsert_journal_entry, prism_delete_journal_entry) filtrées par SHA-256 côté serveur.
 *   La table public.journal_entries a RLS activé et aucun accès direct anon/authenticated.
 */
(function () {
  "use strict";

  const SUPABASE_URL = "https://qhabhkwyfswtuvpuyxmb.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_zrMxhFjMxjp75HYMaj2Gfw_gp7oLFax";

  const STORAGE_JOURNAL_KEY = "prism_v02_journal";
  const LEGACY_JOURNAL_KEY = "prism_journal_v02";
  const STORAGE_SYNC_KEY = "prism_cloud_sync_key_v1";
  const STORAGE_LAST_SYNC = "prism_cloud_last_sync_v1";
  const STORAGE_POSITIONS_KEY = "prism_v03_positions";
  // v1.6.1 (R1/R2) : pierres tombales locales des positions supprimées + ids déjà vus dans le cloud.
  const STORAGE_POS_DELETED = "prism_v03_pos_deleted";
  const STORAGE_POS_SYNCED_IDS = "prism_v03_pos_synced_ids";

  function safeGet(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }

  function safeSet(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (_) {
      return false;
    }
  }

  function safeRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (_) {}
  }

  function readLocalJournal() {
    let primary = [];
    try {
      const raw = safeGet(STORAGE_JOURNAL_KEY, "[]");
      const parsed = JSON.parse(raw || "[]");
      if (Array.isArray(parsed)) primary = parsed;
    } catch (_) {}
    try {
      const legacyRaw = safeGet(LEGACY_JOURNAL_KEY, "");
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if (Array.isArray(legacy) && legacy.length > 0) {
          const seen = new Set(primary.map((e) => String(e.id)));
          let merged = false;
          for (const item of legacy) {
            if (item && item.id != null && !seen.has(String(item.id))) {
              primary.push(item);
              seen.add(String(item.id));
              merged = true;
            }
          }
          if (merged) {
            safeSet(STORAGE_JOURNAL_KEY, JSON.stringify(primary));
          }
        }
      }
    } catch (_) {}
    return primary;
  }

  function writeLocalJournal(list) {
    safeSet(STORAGE_JOURNAL_KEY, JSON.stringify(list));
    const badge = document.getElementById("journalCountBadge");
    if (badge) badge.textContent = String(list.length);
    if (typeof window.__prismRefreshJournal === "function") {
      window.__prismRefreshJournal();
    }
  }

  function getSyncKey() {
    return (safeGet(STORAGE_SYNC_KEY, "") || "").trim();
  }

  function setSyncKey(key) {
    const clean = String(key || "").trim();
    if (clean.length < 24) {
      throw new Error("La clé privée de synchro doit contenir au moins 24 caractères.");
    }
    safeSet(STORAGE_SYNC_KEY, clean);
    return true;
  }

  // v1.6.1 (R6) : estimation indicative de la robustesse de la clé (n'empêche jamais une clé ≥ 24 car.).
  function estimateSyncKeyStrength(key) {
    const k = String(key || "").trim();
    let pool = 0;
    if (/[a-z]/.test(k)) pool += 26;
    if (/[A-Z]/.test(k)) pool += 26;
    if (/[0-9]/.test(k)) pool += 10;
    if (/[^A-Za-z0-9]/.test(k)) pool += 32;
    const distinct = new Set(k.split("")).size;
    const bits = k.length > 0 && pool > 0 ? Math.round(k.length * Math.log2(pool)) : 0;
    const weak = k.length >= 24 && (bits < 80 || distinct < 10);
    return { length: k.length, distinct, bits, weak };
  }

  function clearSyncKey() {
    safeRemove(STORAGE_SYNC_KEY);
    safeRemove(STORAGE_LAST_SYNC);
  }

  async function callRpc(fnName, payload) {
    const res = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + fnName, {
      method: "POST",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = text;
    }
    if (!res.ok) {
      const msg = (data && data.message) ? data.message : ("HTTP " + res.status);
      throw new Error(msg);
    }
    return data;
  }

  function remoteRowToLocal(row) {
    const p = (row && typeof row.payload === "object" && row.payload) ? row.payload : {};
    const riskStr = row.risk_usdc != null ? (String(row.risk_usdc) + " USDC") : (p.riskEur || "—");
    const priceStr = row.entry_price != null ? String(row.entry_price) : (p.price || "—");
    return {
      id: row.client_entry_id || row.id,
      cloudId: row.id,
      ts: row.created_at ? Date.parse(row.created_at) : Date.now(),
      dateParis: row.date_paris || p.dateParis || "",
      instId: row.inst_id || "BTC-USDT-SWAP",
      tf: p.tf || "4H",
      action: row.action || "Note",
      side: row.side || "NEUTRE",
      price: priceStr,
      rsi: p.rsi || "—",
      mtf: p.mtf || "—",
      funding: p.funding || "—",
      riskEur: riskStr,
      rr: p.rr || "—",
      reason: row.reason || "",
      source: row.source || "cloud",
      entry_price: row.entry_price,
      size_usdc: row.size_usdc,
      margin_usdc: row.margin_usdc,
      leverage: row.leverage,
      stop_price: row.stop_price,
      tp_price: row.tp_price,
      liq_price: row.liq_price,
      risk_usdc: row.risk_usdc,
      status: (row.status === "cloture" || p.status === "cloture") ? "cloture" : "ouvert",
      cloudUpdatedAt: row.updated_at || null,
    };
  }

  function toMs(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const t = Date.parse(String(v));
    return Number.isFinite(t) ? t : null;
  }

  function normStatus(v) {
    return v === "cloture" ? "cloture" : "ouvert";
  }

  function parseNumeric(val) {
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string") {
      const cleaned = val.replace(/[^0-9.,-]/g, "").replace(",", ".");
      const n = Number(cleaned);
      if (Number.isFinite(n) && cleaned !== "") return n;
    }
    return null;
  }

  function localEntryToRpcPayload(syncKey, entry) {
    return {
      p_sync_key: syncKey,
      p_client_entry_id: String(entry.id || ("local-" + Date.now())),
      p_inst_id: String(entry.instId || "BTC-USDT-SWAP"),
      p_action: String(entry.action || "Note"),
      p_side: String(entry.side || "NEUTRE"),
      p_reason: String(entry.reason || ""),
      p_date_paris: entry.dateParis ? String(entry.dateParis) : null,
      p_entry_price: parseNumeric(entry.entry_price != null ? entry.entry_price : entry.price),
      p_size_usdc: parseNumeric(entry.size_usdc),
      p_margin_usdc: parseNumeric(entry.margin_usdc),
      p_leverage: parseNumeric(entry.leverage),
      p_stop_price: parseNumeric(entry.stop_price),
      p_tp_price: parseNumeric(entry.tp_price),
      p_liq_price: parseNumeric(entry.liq_price),
      p_risk_usdc: parseNumeric(entry.risk_usdc != null ? entry.risk_usdc : entry.riskEur),
      p_source: entry.source ? String(entry.source) : "prism_terminal",
      p_payload: {
        tf: entry.tf || "4H",
        rsi: entry.rsi || "—",
        mtf: entry.mtf || "—",
        funding: entry.funding || "—",
        riskEur: entry.riskEur || "—",
        rr: entry.rr || "—",
        price: entry.price || "—",
        status: entry.status === "cloture" ? "cloture" : "ouvert",
      },
      p_status: entry.status === "cloture" ? "cloture" : "ouvert",
    };
  }

  async function pullFromCloud(limit) {
    const key = getSyncKey();
    if (key.length < 24) return { ok: false, reason: "no_key", added: 0, total: readLocalJournal().length };
    const rows = await callRpc("prism_list_journal", { p_sync_key: key, p_limit: limit || 200 });
    const local = readLocalJournal();
    const byId = new Map();
    for (const item of local) {
      byId.set(String(item.id), item);
    }
    let added = 0;
    for (const row of (Array.isArray(rows) ? rows : [])) {
      const mapped = remoteRowToLocal(row);
      const k = String(mapped.id);
      if (!byId.has(k)) {
        byId.set(k, mapped);
        added++;
      } else {
        // Attach cloudId if missing locally
        const existing = byId.get(k);
        if (!existing.cloudId && mapped.cloudId) {
          existing.cloudId = mapped.cloudId;
        }
        // v1.6.1 (R3) : statut distant repris si aucune modification locale en attente,
        // ou si la ligne distante est plus récente que la dernière modification locale du statut.
        if (mapped.status === "cloture" || mapped.status === "ouvert") {
          const localStatusAt = toMs(existing.statusUpdatedAt);
          const remoteAt = toMs(mapped.cloudUpdatedAt);
          const remoteNewer = remoteAt !== null && (localStatusAt === null || remoteAt > localStatusAt);
          if (!existing.status) {
            existing.status = mapped.status;
          } else if (!existing.pendingStatusSync || remoteNewer) {
            existing.status = mapped.status;
            if (existing.pendingStatusSync && remoteNewer) {
              // La modification distante est postérieure : elle fait foi.
              delete existing.pendingStatusSync;
            }
          }
          if (mapped.cloudUpdatedAt) existing.cloudUpdatedAt = mapped.cloudUpdatedAt;
        }
      }
    }
    const merged = Array.from(byId.values()).sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
    writeLocalJournal(merged);
    safeSet(STORAGE_LAST_SYNC, new Date().toISOString());
    return { ok: true, added, remoteCount: Array.isArray(rows) ? rows.length : 0, total: merged.length };
  }

  async function pushEntryToCloud(entry) {
    const key = getSyncKey();
    if (key.length < 24) return { ok: false, reason: "no_key" };
    const payload = localEntryToRpcPayload(key, entry);
    const res = await callRpc("prism_upsert_journal_entry", payload);
    return { ok: true, row: Array.isArray(res) ? res[0] : res };
  }

  async function deleteFromCloud(cloudId) {
    const key = getSyncKey();
    if (key.length < 24 || !cloudId) return { ok: false, reason: "no_key_or_id" };
    const deleted = await callRpc("prism_delete_journal_entry", { p_sync_key: key, p_id: cloudId });
    return { ok: true, deleted: Boolean(deleted) };
  }


  async function updateJournalStatus(entryId, nextStatus) {
    const cleanStatus = nextStatus === "cloture" ? "cloture" : "ouvert";
    const local = readLocalJournal();
    let target = null;
    for (const item of local) {
      if (String(item.id) === String(entryId)) {
        item.status = cleanStatus;
        item.statusUpdatedAt = new Date().toISOString();
        item.pendingStatusSync = true;
        target = item;
        break;
      }
    }
    if (!target) return { ok: false, reason: "not_found" };
    writeLocalJournal(local);
    const key = getSyncKey();
    if (key.length >= 24) {
      try {
        const up = await pushEntryToCloud(target);
        if (up.ok) {
          if (up.row && up.row.id && !target.cloudId) target.cloudId = up.row.id;
          if (up.row && up.row.updated_at) target.cloudUpdatedAt = up.row.updated_at;
          delete target.pendingStatusSync;
          writeLocalJournal(local);
          return { ok: true, cloud: true, status: cleanStatus };
        }
        // Pas de clé / envoi non confirmé : reste en attente, retenté au prochain syncNow().
        return { ok: true, cloud: false, pending: true, status: cleanStatus };
      } catch (e) {
        return { ok: true, cloud: false, pending: true, status: cleanStatus, error: e && e.message ? e.message : String(e) };
      }
    }
    return { ok: true, cloud: false, pending: true, status: cleanStatus };
  }

  // v1.6.1 (R3) : renvoie les statuts Ouvert/Clôturé dont l'envoi a échoué ou a été fait hors-ligne.
  async function retryPendingJournalStatuses() {
    const key = getSyncKey();
    if (key.length < 24) return { retried: 0, remaining: 0 };
    const local = readLocalJournal();
    let retried = 0;
    let remaining = 0;
    for (const item of local) {
      if (!item || !item.pendingStatusSync) continue;
      try {
        const up = await pushEntryToCloud(item);
        if (up.ok) {
          if (up.row && up.row.id && !item.cloudId) item.cloudId = up.row.id;
          if (up.row && up.row.updated_at) item.cloudUpdatedAt = up.row.updated_at;
          delete item.pendingStatusSync;
          retried++;
        } else {
          remaining++;
        }
      } catch (_) {
        remaining++;
      }
    }
    if (retried > 0) writeLocalJournal(local);
    return { retried, remaining };
  }

  function readLocalPositions() {
    try {
      const parsed = JSON.parse(safeGet(STORAGE_POSITIONS_KEY, "{}") || "{}");
      return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeLocalPositions(map) {
    const clean = (map && typeof map === "object" && !Array.isArray(map)) ? map : {};
    safeSet(STORAGE_POSITIONS_KEY, JSON.stringify(clean));
    if (typeof window.__prismRefreshPositions === "function") {
      try { window.__prismRefreshPositions(); } catch (_) {}
    }
    try {
      window.dispatchEvent(new CustomEvent("prism:positions-updated", { detail: { count: Object.keys(clean).length } }));
    } catch (_) {}
  }

  function normInst(v) {
    return String(v || "").trim().toUpperCase();
  }

  function readPosTombstones() {
    try {
      const parsed = JSON.parse(safeGet(STORAGE_POS_DELETED, "{}") || "{}");
      return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writePosTombstones(map) {
    safeSet(STORAGE_POS_DELETED, JSON.stringify(map && typeof map === "object" ? map : {}));
  }

  function readSyncedPosIds() {
    try {
      const parsed = JSON.parse(safeGet(STORAGE_POS_SYNCED_IDS, "[]") || "[]");
      return new Set((Array.isArray(parsed) ? parsed : []).map(normInst).filter(Boolean));
    } catch (_) {
      return new Set();
    }
  }

  function writeSyncedPosIds(set) {
    safeSet(STORAGE_POS_SYNCED_IDS, JSON.stringify(Array.from(set).sort()));
  }

  function markPositionDeleted(instId) {
    const inst = normInst(instId);
    if (!inst) return false;
    const t = readPosTombstones();
    t[inst] = new Date().toISOString();
    writePosTombstones(t);
    return true;
  }

  function clearPositionTombstone(instId) {
    const inst = normInst(instId);
    const t = readPosTombstones();
    if (Object.prototype.hasOwnProperty.call(t, inst)) {
      delete t[inst];
      writePosTombstones(t);
    }
  }

  // Appelé quand une position est (ré)enregistrée localement : horodate et lève une éventuelle suppression.
  // v1.6.2 (R2) : après import (backup JSON, #sync=, #pos=), horodate chaque position importée
  // et lève son éventuel tombstone local, pour qu'elle se synchronise comme une modification locale récente.
  function markPositionsImported(instIds) {
    const ids = Array.isArray(instIds) ? instIds : Object.keys(readLocalPositions());
    let n = 0;
    for (const id of ids) {
      const inst = normInst(id);
      if (!inst) continue;
      clearPositionTombstone(inst);
      const local = readLocalPositions();
      if (local[inst] && typeof local[inst] === "object") {
        local[inst] = Object.assign({}, local[inst], { updatedAt: new Date().toISOString() });
        safeSet(STORAGE_POSITIONS_KEY, JSON.stringify(local));
        n++;
      }
    }
    return n;
  }

  function markPositionSaved(instId) {
    const inst = normInst(instId);
    if (!inst) return false;
    clearPositionTombstone(inst);
    const local = readLocalPositions();
    if (local[inst] && typeof local[inst] === "object") {
      local[inst] = Object.assign({}, local[inst], { updatedAt: new Date().toISOString() });
      safeSet(STORAGE_POSITIONS_KEY, JSON.stringify(local));
    }
    return true;
  }

  function remotePositionRowToLocal(row) {
    const entry = parseNumeric(row.entry);
    if (entry === null || entry <= 0) return null;
    const lev = parseNumeric(row.leverage);
    return {
      side: String(row.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG",
      entry,
      stop: parseNumeric(row.stop),
      tp: parseNumeric(row.tp),
      margin: parseNumeric(row.margin),
      leverage: lev && lev > 0 ? lev : 1,
      liq: parseNumeric(row.liq),
      tf: row.tf ? String(row.tf) : "15m",
      updatedAt: row.updated_at || null,
    };
  }

  function positionContentDiffers(a, b) {
    if (!a || !b) return true;
    const fields = ["side", "entry", "stop", "tp", "margin", "leverage", "liq", "tf"];
    for (const f of fields) {
      const x = a[f] === undefined ? null : a[f];
      const y = b[f] === undefined ? null : b[f];
      if (f === "side") {
        if (String(x || "LONG").toUpperCase() !== String(y || "LONG").toUpperCase()) return true;
      } else if (f === "tf") {
        if (String(x || "15m") !== String(y || "15m")) return true;
      } else {
        const nx = parseNumeric(x);
        const ny = parseNumeric(y);
        if (nx !== ny) return true;
      }
    }
    return false;
  }

  async function pullPositionsFromCloud() {
    const key = getSyncKey();
    if (key.length < 24) {
      const local = readLocalPositions();
      return { ok: false, reason: "no_key", added: 0, total: Object.keys(local).length };
    }
    const rows = await callRpc("prism_list_positions", { p_sync_key: key });
    const local = readLocalPositions();
    let added = 0;
    let updated = 0;
    for (const row of (Array.isArray(rows) ? rows : [])) {
      const inst = String(row.inst_id || "").trim().toUpperCase();
      if (!inst) continue;
      const mapped = remotePositionRowToLocal(row);
      if (!mapped) continue;
      const tomb = toMs(readPosTombstones()[inst]);
      if (tomb !== null) {
        const remoteAt = toMs(mapped.updatedAt);
        if (remoteAt === null || remoteAt <= tomb) continue; // supprimée localement, pas de réimport
        clearPositionTombstone(inst);
      }
      if (!local[inst]) {
        local[inst] = mapped;
        added++;
      } else {
        const localAt = toMs(local[inst].updatedAt);
        const remoteAt = toMs(mapped.updatedAt);
        if (localAt !== null && (remoteAt === null || localAt > remoteAt)) continue; // local plus récent
        local[inst] = Object.assign({}, local[inst], mapped);
        updated++;
      }
    }
    writeLocalPositions(local);
    return { ok: true, added, updated, remoteCount: Array.isArray(rows) ? rows.length : 0, total: Object.keys(local).length };
  }

  async function pushPositionToCloud(instId, pos) {
    const key = getSyncKey();
    if (key.length < 24) return { ok: false, reason: "no_key" };
    const inst = String(instId || "").trim().toUpperCase();
    const entry = parseNumeric(pos && pos.entry);
    if (!inst || entry === null || entry <= 0) return { ok: false, reason: "invalid_position" };
    const res = await callRpc("prism_upsert_position", {
      p_sync_key: key,
      p_inst_id: inst,
      p_side: String(pos.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG",
      p_entry: entry,
      p_stop: parseNumeric(pos.stop),
      p_tp: parseNumeric(pos.tp),
      p_margin: parseNumeric(pos.margin),
      p_leverage: parseNumeric(pos.leverage) || 1,
      p_liq: parseNumeric(pos.liq),
      p_tf: pos.tf ? String(pos.tf) : "15m",
      p_payload: { source: "prism_terminal_v16" },
    });
    const row = Array.isArray(res) ? res[0] : res;
    if (row && row.updated_at) {
      const local = readLocalPositions();
      if (local[inst] && typeof local[inst] === "object") {
        local[inst] = Object.assign({}, local[inst], { updatedAt: row.updated_at });
        safeSet(STORAGE_POSITIONS_KEY, JSON.stringify(local));
      }
    }
    return { ok: true, row };
  }

  async function deletePositionFromCloud(instId) {
    if (instId) markPositionDeleted(instId);
    const key = getSyncKey();
    if (key.length < 24 || !instId) return { ok: false, reason: "no_key_or_id" };
    const deleted = await callRpc("prism_delete_position", {
      p_sync_key: key,
      p_inst_id: String(instId).trim().toUpperCase(),
    });
    if (deleted) {
      const t = readPosTombstones();
      const inst = normInst(instId);
      if (t[inst] && typeof t[inst] === "object") t[inst].cloudDeleted = true;
      else if (t[inst]) t[inst] = { deletedAt: t[inst], cloudDeleted: true };
      writePosTombstones(t);
    }
    return { ok: true, deleted: Boolean(deleted) };
  }

  // v1.6.1 (R1) : suppression complète (local + tombstone + cloud), alias explicite.
  async function deletePosition(instId) {
    const inst = normInst(instId);
    if (!inst) return { ok: false, reason: "no_id" };
    markPositionDeleted(inst);
    const local = readLocalPositions();
    if (Object.prototype.hasOwnProperty.call(local, inst)) {
      delete local[inst];
      writeLocalPositions(local);
    }
    try {
      return await deletePositionFromCloud(inst);
    } catch (e) {
      return { ok: false, pending: true, error: e && e.message ? e.message : String(e) };
    }
  }

  function tombstoneAt(v) {
    if (v && typeof v === "object") return toMs(v.deletedAt);
    return toMs(v);
  }

  function tombstoneCloudDeleted(v) {
    return Boolean(v && typeof v === "object" && v.cloudDeleted);
  }

  async function syncPositionsNow() {
    const key = getSyncKey();
    if (key.length < 24) return { ok: false, reason: "no_key" };
    const remoteRows = await callRpc("prism_list_positions", { p_sync_key: key });
    const remoteMap = new Map();
    for (const row of (Array.isArray(remoteRows) ? remoteRows : [])) {
      const inst = normInst(row.inst_id);
      const mapped = remotePositionRowToLocal(row);
      if (inst && mapped) remoteMap.set(inst, mapped);
    }
    const local = readLocalPositions();
    const tombstones = readPosTombstones();
    const syncedIds = readSyncedPosIds();
    const cloudIds = new Set(remoteMap.keys());
    // v1.6.2 (R2) : 1er passage après mise à jour depuis v1.6.0 (prism_v03_pos_synced_ids absent).
    // Si le cloud contient déjà des positions, l'état cloud fait foi pour les positions locales héritées
    // SANS updatedAt et absentes du cloud (probablement supprimées ailleurs) : elles ne sont pas renvoyées.
    // Les positions locales horodatées, ou un cloud totalement vide, sont poussées normalement.
    let firstPassAfterUpgrade = false;
    try { firstPassAfterUpgrade = localStorage.getItem(STORAGE_POS_SYNCED_IDS) === null; } catch (_) {}
    const cloudHadPositionsAtStart = remoteMap.size > 0;
    let pushed = 0;
    let added = 0;
    let removedLocal = 0;
    let removedCloud = 0;
    let updatedLocal = 0;

    // 1) Suppressions locales (tombstones) : ne jamais réimporter une position supprimée ici,
    //    et retenter la suppression cloud si elle n'a pas abouti.
    for (const inst of Object.keys(tombstones)) {
      const tAt = tombstoneAt(tombstones[inst]);
      const loc = local[inst];
      const locAt = loc ? toMs(loc.updatedAt) : null;
      if (loc && locAt !== null && tAt !== null && locAt > tAt) {
        // Ré-enregistrée localement après la suppression : la suppression ne s'applique plus.
        delete tombstones[inst];
        continue;
      }
      if (loc) {
        delete local[inst];
        removedLocal++;
      }
      if (remoteMap.has(inst)) {
        const remoteAt = toMs(remoteMap.get(inst).updatedAt);
        if (remoteAt !== null && tAt !== null && remoteAt > tAt) {
          // Recréée/modifiée dans le cloud après la suppression locale : le cloud fait foi.
          delete tombstones[inst];
          continue;
        }
        try {
          await callRpc("prism_delete_position", { p_sync_key: key, p_inst_id: inst });
          removedCloud++;
          remoteMap.delete(inst);
          cloudIds.delete(inst);
          tombstones[inst] = { deletedAt: typeof tombstones[inst] === "object" ? tombstones[inst].deletedAt : tombstones[inst], cloudDeleted: true };
        } catch (_) {
          // Suppression cloud à retenter plus tard : on garde le tombstone et on n'importe pas.
          remoteMap.delete(inst);
        }
      }
    }

    // 2) Positions locales absentes du cloud
    for (const inst of Object.keys(local)) {
      if (remoteMap.has(inst)) continue;
      if (syncedIds.has(inst)) {
        // Déjà vue dans le cloud auparavant et désormais absente : supprimée sur un autre appareil.
        delete local[inst];
        removedLocal++;
        tombstones[inst] = { deletedAt: new Date().toISOString(), cloudDeleted: true };
        continue;
      }
      if (firstPassAfterUpgrade && cloudHadPositionsAtStart && toMs(local[inst] && local[inst].updatedAt) === null) {
        // Héritée de v1.6.0, sans horodatage, absente d'un cloud déjà peuplé : l'état cloud fait foi.
        delete local[inst];
        removedLocal++;
        continue;
      }
      try {
        const up = await pushPositionToCloud(inst, local[inst]);
        if (up.ok) {
          pushed++;
          cloudIds.add(inst);
          if (up.row && up.row.updated_at) local[inst] = Object.assign({}, local[inst], { updatedAt: up.row.updated_at });
        }
      } catch (_) {}
    }

    // 3) Positions présentes dans le cloud
    for (const [inst, mapped] of remoteMap.entries()) {
      if (!local[inst]) {
        local[inst] = mapped;
        added++;
        continue;
      }
      const loc = local[inst];
      if (!positionContentDiffers(loc, mapped)) {
        local[inst] = Object.assign({}, loc, { updatedAt: mapped.updatedAt || loc.updatedAt || null });
        continue;
      }
      const localAt = toMs(loc.updatedAt);
      const remoteAt = toMs(mapped.updatedAt);
      if (localAt !== null && (remoteAt === null || localAt > remoteAt)) {
        // Local plus récent : on pousse la version locale au lieu d'écraser.
        try {
          const up = await pushPositionToCloud(inst, loc);
          if (up.ok) {
            pushed++;
            if (up.row && up.row.updated_at) local[inst] = Object.assign({}, loc, { updatedAt: up.row.updated_at });
          }
        } catch (_) {}
      } else {
        local[inst] = Object.assign({}, loc, mapped);
        updatedLocal++;
      }
    }

    writePosTombstones(tombstones);
    writeSyncedPosIds(cloudIds);
    writeLocalPositions(local);
    return { ok: true, added, pushed, removedLocal, removedCloud, updatedLocal, total: Object.keys(local).length };
  }

  async function syncNow() {
    const key = getSyncKey();
    if (key.length < 24) return { ok: false, reason: "no_key" };
    // v1.6.2 (R3) : lire et fusionner le Journal distant AVANT de renvoyer les statuts en attente,
    // pour qu'un statut local en attente plus ancien ne puisse jamais écraser un statut distant plus récent
    // (pullFromCloud reprend le distant plus récent et efface pendingStatusSync).
    // Si la lecture distante échoue, on ne pousse aucun statut en attente (retenté au prochain syncNow).
    const pullRes = await pullFromCloud(200);
    if (pullRes && pullRes.ok) {
      try {
        await retryPendingJournalStatuses();
      } catch (_) {}
    }
    const local = readLocalJournal();
    let pushed = 0;
    for (const item of local) {
      if (!item.cloudId && item.reason) {
        const up = await pushEntryToCloud(item);
        if (up.ok && up.row && up.row.id) {
          item.cloudId = up.row.id;
          pushed++;
        }
      }
    }
    if (pushed > 0) writeLocalJournal(local);
    let posRes = { ok: false, added: 0, pushed: 0, total: Object.keys(readLocalPositions()).length };
    try {
      posRes = await syncPositionsNow();
    } catch (e) {
      console.warn("[PRISM CloudSync] Synchro positions ignorée:", e && e.message);
    }
    safeSet(STORAGE_LAST_SYNC, new Date().toISOString());
    return { ok: true, added: pullRes.added, pushed, total: local.length, positionsAdded: posRes.added || 0, positionsPushed: posRes.pushed || 0, positionsTotal: posRes.total || 0 };
  }

  // Fallback lien 1 clic : #add-journal=<base64url(JSON)>
  function decodeBase64UrlUtf8(b64u) {
    const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  var PRISM_ALLOWED_ACTIONS = ["Entrée", "Sortie", "Observation"];
  var PRISM_ALLOWED_SIDES = ["LONG", "SHORT", "NEUTRE"];
  function cleanStr(v, max) {
    if (v === undefined || v === null) return "";
    return String(v).replace(/[<>]/g, "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, max);
  }
  function cleanPattern(v, re, max) {
    return cleanStr(v, 400).replace(re, "").slice(0, max);
  }
  function clearHash() {
    try {
      if (window.history && typeof window.history.replaceState === "function") {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
    } catch (e) {}
  }

  function importFromHash() {
    const hash = window.location.hash || "";
    const prefix = "#add-journal=";
    if (!hash.startsWith(prefix)) return { imported: 0 };
    try {
      const encoded = hash.slice(prefix.length).trim();
      const parsed = JSON.parse(decodeBase64UrlUtf8(encoded));
      const items = (Array.isArray(parsed) ? parsed : [parsed]).slice(0, 10);
      const local = readLocalJournal();
      const seen = new Set(local.map((e) => String(e.id)));
      let imported = 0;
      for (const raw of items) {
        if (!raw || typeof raw !== "object") continue;
        const reason = cleanStr(raw.reason, 1000);
        if (!reason) continue;
        let id = cleanPattern(raw.id || raw.clientEntryId || raw.client_entry_id || "", /[^A-Za-z0-9_-]/g, 80);
        if (!id) id = "link-" + Date.now() + "-" + imported;
        if (seen.has(id)) continue;
        const actionIn = cleanStr(raw.action, 32);
        const sideIn = cleanStr(raw.side, 16).toUpperCase();
        const priceRaw = raw.price != null ? raw.price : (raw.entry_price != null ? raw.entry_price : "—");
        const riskRaw = raw.riskEur != null ? raw.riskEur : (raw.risk_usdc != null ? (raw.risk_usdc + " USDC") : "—");
        const tsNum = Number(raw.ts);
        const entry = {
          id,
          clientEntryId: id,
          ts: Number.isFinite(tsNum) && tsNum > 0 ? tsNum : Date.now(),
          dateParis: cleanStr(raw.dateParis || raw.date_paris || "", 32),
          instId: cleanPattern(raw.instId || raw.inst_id || "BTC-USDT-SWAP", /[^A-Za-z0-9\/-]/g, 32) || "BTC-USDT-SWAP",
          tf: cleanStr(raw.tf || "4H", 16),
          action: PRISM_ALLOWED_ACTIONS.indexOf(actionIn) >= 0 ? actionIn : "Observation",
          side: PRISM_ALLOWED_SIDES.indexOf(sideIn) >= 0 ? sideIn : "NEUTRE",
          price: cleanStr(priceRaw, 32) || "—",
          rsi: cleanStr(raw.rsi || "—", 32),
          mtf: cleanStr(raw.mtf || "—", 32),
          funding: cleanStr(raw.funding || "—", 32),
          riskEur: cleanStr(riskRaw, 32) || "—",
          rr: cleanStr(raw.rr || "—", 32),
          reason,
          source: "one_click_link",
        };
        local.unshift(entry);
        seen.add(id);
        imported++;
      }
      if (imported > 0) writeLocalJournal(local);
      clearHash();
      window.__PRISM_PENDING_IMPORT = imported;
      return { imported, pendingCloud: imported > 0 };
    } catch (err) {
      console.warn("[PRISM CloudSync] Lien 1 clic invalide, ignoré.");
      clearHash();
      return { imported: 0, error: "invalid_link" };
    }
  }

  let currentSyncState = { state: "local", label: "Sur cet appareil uniquement", lastAt: null, detail: "" };

  function formatParisHHMM(d) {
    try {
      const parts = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(d || new Date());
      const hh = (parts.find((p) => p.type === "hour") || {}).value || "00";
      const mm = (parts.find((p) => p.type === "minute") || {}).value || "00";
      return hh + " h " + mm;
    } catch (_) {
      const now = d || new Date();
      return String(now.getHours()).padStart(2, "0") + " h " + String(now.getMinutes()).padStart(2, "0");
    }
  }

  function applySyncStateToEl(el, st) {
    if (!el) return;
    el.dataset.syncState = st.state;
    el.textContent = st.label;
    el.classList.toggle("is-clickable", st.state === "error");
    if (st.state === "error") {
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.title = "Cliquer pour réessayer la synchronisation";
    } else {
      el.removeAttribute("role");
      el.removeAttribute("tabindex");
      el.title = st.detail || st.label;
    }
  }

  function broadcastSyncState(state, detail) {
    let label = "Sur cet appareil uniquement";
    let lastAt = currentSyncState.lastAt;
    if (state === "pending") {
      label = "Enregistré ici · En attente";
    } else if (state === "synced") {
      lastAt = formatParisHHMM(new Date());
      label = "Synchronisé à " + lastAt;
    } else if (state === "error") {
      label = "Échec · Réessayer";
    }
    currentSyncState = { state, label, lastAt, detail: detail || label };

    applySyncStateToEl(document.getElementById("v141JournalSyncPill"), currentSyncState);
    applySyncStateToEl(document.getElementById("v141TodaySyncPill"), currentSyncState);

    const hdrBtn = document.getElementById("v141CloudHeaderBtn");
    if (hdrBtn) {
      hdrBtn.dataset.syncState = state;
      const dot = hdrBtn.querySelector(".v141-cloud-badge");
      if (dot) {
        dot.textContent = state === "synced" ? "✓" : (state === "pending" ? "…" : (state === "error" ? "!" : ""));
      }
      hdrBtn.title = "Synchro journal : " + label;
    }
    const popStatus = document.getElementById("v141CloudPopoverStatus");
    if (popStatus) {
      popStatus.textContent = label;
      popStatus.dataset.syncState = state;
    }
    const popDetail = document.getElementById("v141CloudPopoverDetail");
    if (popDetail) {
      popDetail.textContent = detail || (state === "local" ? "Aucune clé cloud active. Tes notes restent sur cet appareil." : label);
    }
  }

  function triggerRetryIfError(el) {
    if (!el || el.dataset.v141RetryBound) return;
    el.dataset.v141RetryBound = "1";
    const handler = async () => {
      if (currentSyncState.state !== "error") return;
      broadcastSyncState("pending", "Nouvelle tentative de synchronisation…");
      try {
        const r = await syncNow();
        if (r && r.ok) {
          broadcastSyncState("synced", "Synchro OK (" + r.total + " entrées).");
        } else {
          broadcastSyncState("local", "Saisis d'abord ta clé privée de synchro.");
        }
      } catch (e) {
        broadcastSyncState("error", "Échec : " + (e && e.message ? e.message : e));
      }
    };
    el.addEventListener("click", handler);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handler(); }
    });
  }

  function mountUiCard() {
    const tab = document.getElementById("tab-journal");
    if (!tab || document.getElementById("prismCloudSyncCard")) return;

    const card = document.createElement("div");
    card.id = "prismCloudSyncCard";
    card.className = "card prism-cloud-card";
    card.innerHTML = [
      '<div class="card-head"><h3>Synchro Cloud privée (Supabase)</h3><span id="prismCloudStatusBadge" class="badge">Sur cet appareil</span></div>',
      '<p class="card-note">Synchronise automatiquement ton journal et tes positions ouvertes entre iPhone, iPad et ordinateur. Ta clé reste stockée uniquement sur cet appareil (jamais dans le code).</p>',
      '<div class="prism-cloud-controls">',
      '  <input type="password" id="prismCloudKeyInput" class="prism-cloud-input" placeholder="Clé privée de synchro (24+ car.)" autocomplete="off" aria-label="Clé privée de synchronisation">',
      '  <div class="prism-cloud-actions">',
      '    <button type="button" id="prismCloudSaveBtn" class="btn-mini primary">Activer</button>',
      '    <button type="button" id="prismCloudSyncBtn" class="btn-mini">Synchroniser</button>',
      '    <button type="button" id="prismCloudClearBtn" class="btn-mini danger">Déconnecter</button>',
      '  </div>',
      '</div>',
      '<p id="prismCloudMsg" class="card-note prism-cloud-msg"></p>',
    ].join("\n");

    tab.appendChild(card);

    const badge = document.getElementById("prismCloudStatusBadge");
    const input = document.getElementById("prismCloudKeyInput");
    const msg = document.getElementById("prismCloudMsg");

    function updateStatus(text, isOk, syncStateOverride) {
      if (badge) {
        badge.textContent = isOk ? "Active" : "Sur cet appareil";
        badge.className = isOk ? "badge prism-cloud-badge-ok" : "badge";
      }
      if (msg && text) msg.textContent = text;
      if (syncStateOverride) broadcastSyncState(syncStateOverride, text);
    }

    triggerRetryIfError(document.getElementById("v141JournalSyncPill"));

    if (getSyncKey().length >= 24) {
      updateStatus("Clé enregistrée localement. Synchronisation prête.", true, "pending");
    } else {
      broadcastSyncState("local", "Tes entrées restent enregistrées sur cet appareil uniquement.");
    }

    document.getElementById("prismCloudSaveBtn").addEventListener("click", async () => {
      try {
        const strength = estimateSyncKeyStrength(input.value);
        setSyncKey(input.value);
        input.value = "";
        updateStatus("Clé enregistrée. Synchronisation en cours...", true, "pending");
        const r = await syncNow();
        const warn = strength.weak ? " · Note : cette clé paraît peu variée ; une clé longue et aléatoire (lettres, chiffres, symboles) protège mieux ton espace privé." : "";
        updateStatus("Synchro OK (" + r.total + " entrées journal, " + (r.positionsTotal || 0) + " positions)." + warn, true, "synced");
      } catch (e) {
        updateStatus("Erreur : " + (e.message || e), false, "error");
      }
    });

    document.getElementById("prismCloudSyncBtn").addEventListener("click", async () => {
      try {
        updateStatus("Synchronisation en cours...", getSyncKey().length >= 24, "pending");
        const r = await syncNow();
        if (!r.ok) {
          updateStatus("Saisis d'abord ta clé privée de synchro.", false, "local");
        } else {
          updateStatus("Synchro OK (" + r.total + " entrées journal, " + (r.positionsTotal || 0) + " positions).", true, "synced");
        }
      } catch (e) {
        updateStatus("Erreur synchro : " + (e.message || e), getSyncKey().length >= 24, "error");
      }
    });

    document.getElementById("prismCloudClearBtn").addEventListener("click", () => {
      clearSyncKey();
      updateStatus("Déconnecté sur cet appareil (le journal local reste conservé).", false, "local");
    });
  }

  window.PrismCloudSync = {
    getSyncKey,
    setSyncKey,
    clearSyncKey,
    pullFromCloud,
    pushEntryToCloud,
    deleteFromCloud,
    syncNow,
    updateJournalStatus,
    pullPositionsFromCloud,
    pushPositionToCloud,
    deletePositionFromCloud,
    deletePosition,
    markPositionDeleted,
    markPositionSaved,
    markPositionsImported,
    clearPositionTombstone,
    retryPendingJournalStatuses,
    estimateSyncKeyStrength,
    syncPositionsNow,
    importFromHash,
    getSyncState: () => ({ ...currentSyncState }),
    refreshSyncBadges: () => {
      applySyncStateToEl(document.getElementById("v141JournalSyncPill"), currentSyncState);
      applySyncStateToEl(document.getElementById("v141TodaySyncPill"), currentSyncState);
      triggerRetryIfError(document.getElementById("v141JournalSyncPill"));
      triggerRetryIfError(document.getElementById("v141TodaySyncPill"));
    }
  };
  // Alias demandé par l'audit (R1) : window.PRISMCloudSync === window.PrismCloudSync
  window.PRISMCloudSync = window.PrismCloudSync;

  function showPendingImport(res) {
    if (!res || !res.imported) return false;
    const detail = res.imported + " entrée(s) importée(s) en local uniquement. Clique sur « Synchroniser » pour les envoyer dans ton cloud.";
    const msg = document.getElementById("prismCloudMsg");
    if (msg) msg.textContent = detail;
    broadcastSyncState("pending", detail);
    return true;
  }

  window.addEventListener("hashchange", () => { showPendingImport(importFromHash()); });
  document.addEventListener("DOMContentLoaded", () => {
    mountUiCard();
    const importRes = importFromHash();
    const pending = showPendingImport(importRes);
    if (!pending && getSyncKey().length >= 24) {
      syncNow().then((r) => {
        const badge = document.getElementById("prismCloudStatusBadge");
        const msg = document.getElementById("prismCloudMsg");
        if (r && r.ok) {
          if (badge) {
            badge.textContent = "Active";
            badge.className = "badge prism-cloud-badge-ok";
          }
          const okTxt = "Synchro auto OK (" + r.total + " entrées journal, " + (r.positionsTotal || 0) + " positions).";
          if (msg) msg.textContent = okTxt;
          broadcastSyncState("synced", okTxt);
        }
      }).catch((e) => {
        const errTxt = "Synchro auto indisponible : " + (e && e.message ? e.message : e);
        const msg = document.getElementById("prismCloudMsg");
        if (msg) msg.textContent = errTxt;
        broadcastSyncState("error", errTxt);
      });
    }
  });
})();
