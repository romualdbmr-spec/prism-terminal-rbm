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
    };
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
      },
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

  async function syncNow() {
    const key = getSyncKey();
    if (key.length < 24) return { ok: false, reason: "no_key" };
    const pullRes = await pullFromCloud(200);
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
    safeSet(STORAGE_LAST_SYNC, new Date().toISOString());
    return { ok: true, added: pullRes.added, pushed, total: local.length };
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

  function mountUiCard() {
    const tab = document.getElementById("tab-journal");
    if (!tab || document.getElementById("prismCloudSyncCard")) return;

    const card = document.createElement("div");
    card.id = "prismCloudSyncCard";
    card.className = "card prism-cloud-card";
    card.innerHTML = [
      '<div class="card-head"><h3>Synchro Cloud privée (Supabase)</h3><span id="prismCloudStatusBadge" class="badge">Non configurée</span></div>',
      '<p class="card-note">Synchronise automatiquement ton journal entre iPhone, iPad et ordinateur. Ta clé reste stockée uniquement sur cet appareil (jamais dans le code).</p>',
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

    tab.prepend(card);

    const badge = document.getElementById("prismCloudStatusBadge");
    const input = document.getElementById("prismCloudKeyInput");
    const msg = document.getElementById("prismCloudMsg");

    function updateStatus(text, isOk) {
      if (badge) {
        badge.textContent = isOk ? "Active" : "Non configurée";
        badge.className = isOk ? "badge prism-cloud-badge-ok" : "badge";
      }
      if (msg && text) msg.textContent = text;
    }

    if (getSyncKey().length >= 24) {
      updateStatus("Clé enregistrée localement. Synchronisation prête.", true);
    }

    document.getElementById("prismCloudSaveBtn").addEventListener("click", async () => {
      try {
        setSyncKey(input.value);
        input.value = "";
        updateStatus("Clé enregistrée. Synchronisation en cours...", true);
        const r = await syncNow();
        updateStatus("Synchro OK (" + r.total + " entrées, +" + r.added + " importées, +" + r.pushed + " envoyées).", true);
      } catch (e) {
        updateStatus("Erreur : " + (e.message || e), false);
      }
    });

    document.getElementById("prismCloudSyncBtn").addEventListener("click", async () => {
      try {
        updateStatus("Synchronisation en cours...", getSyncKey().length >= 24);
        const r = await syncNow();
        if (!r.ok) {
          updateStatus("Saisis d'abord ta clé privée de synchro.", false);
        } else {
          updateStatus("Synchro OK (" + r.total + " entrées, +" + r.added + " importées, +" + r.pushed + " envoyées).", true);
        }
      } catch (e) {
        updateStatus("Erreur synchro : " + (e.message || e), getSyncKey().length >= 24);
      }
    });

    document.getElementById("prismCloudClearBtn").addEventListener("click", () => {
      clearSyncKey();
      updateStatus("Déconnecté sur cet appareil (le journal local reste conservé).", false);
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
    importFromHash,
  };

  function showPendingImport(res) {
    if (!res || !res.imported) return false;
    const msg = document.getElementById("prismCloudMsg");
    if (msg) {
      msg.textContent = res.imported + " entrée(s) importée(s) en local uniquement. Clique sur « Synchroniser » pour les envoyer dans ton cloud.";
    }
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
          if (msg) {
            msg.textContent = "Synchro auto OK (" + r.total + " entrées, +" + r.added + " importées).";
          }
        }
      }).catch((e) => {
        const msg = document.getElementById("prismCloudMsg");
        if (msg) msg.textContent = "Synchro auto indisponible : " + (e && e.message ? e.message : e);
      });
    }
  });
})();
