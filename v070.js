/* ============================================================================
 * PRISM Terminal — Module v0.7.0 (0 EUR, 100 % local, zéro appel tiers)
 *   1. Générateur QR Code ISO/IEC 18004 100 % local (Versions 1..20, ECC L)
 *   2. Encodeur / décodeur #sync= (iPad <-> iPhone)
 *   3. Contrôle express 4 points avant entrée (risque, R/R, corrélation, macro 24h)
 *   4. Découpe Replay zéro fuite future
 *   5. Analyse Carnet d'ordres OKX (murs Bid/Ask & déséquilibre)
 * ============================================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV070 = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ==========================================================================
  // 1. GÉNÉRATEUR QR CODE ISO/IEC 18004 100 % LOCAL (Byte mode, ECC Level L)
  // ==========================================================================
  // Table ECC Level L for Versions 1..20: [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
  const QR_VER_L = [
    null,
    [26, 7, 1, 19, 0, 0],
    [44, 10, 1, 34, 0, 0],
    [70, 15, 1, 55, 0, 0],
    [100, 20, 1, 80, 0, 0],
    [134, 26, 1, 108, 0, 0],
    [172, 18, 2, 68, 0, 0],
    [196, 20, 2, 78, 0, 0],
    [242, 24, 2, 97, 0, 0],
    [292, 30, 2, 116, 0, 0],
    [346, 18, 2, 68, 2, 69],
    [404, 20, 4, 81, 0, 0],
    [466, 24, 2, 92, 2, 93],
    [532, 26, 4, 107, 0, 0],
    [581, 30, 3, 115, 1, 116],
    [655, 22, 5, 87, 1, 88],
    [733, 24, 5, 98, 1, 99],
    [815, 28, 1, 107, 5, 108],
    [901, 30, 5, 120, 1, 121],
    [991, 28, 3, 113, 4, 114],
    [1085, 28, 3, 107, 5, 108]
  ];

  const QR_ALIGN = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
    [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]
  ];

  // GF(256) log/exp tables (primitive poly 0x11D)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Array(ecLen).fill(0);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.shift();
      rem.push(0);
      if (factor !== 0) {
        for (let j = 0; j < ecLen; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(str));
    }
    const s = unescape(encodeURIComponent(str));
    const arr = [];
    for (let i = 0; i < s.length; i++) arr.push(s.charCodeAt(i));
    return arr;
  }

  function generateQRMatrix(text) {
    if (typeof text !== "string" || text.length === 0) {
      throw new Error("Texte QR vide");
    }
    const bytes = utf8Bytes(text);
    let version = 0;
    for (let v = 1; v <= 20; v++) {
      const info = QR_VER_L[v];
      const dataCap = info[2] * info[3] + info[4] * info[5];
      const countBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + bytes.length * 8;
      if (neededBits <= dataCap * 8) {
        version = v;
        break;
      }
    }
    if (version === 0) {
      throw new Error("Données trop volumineuses pour un QR code local (max ~850 octets)");
    }

    const info = QR_VER_L[version];
    const ecPerBlock = info[1];
    const g1Blocks = info[2], g1Data = info[3], g2Blocks = info[4], g2Data = info[5];
    const dataCap = g1Blocks * g1Data + g2Blocks * g2Data;

    // Build bit stream: mode 0100 (Byte), count, payload, terminator, pad bytes
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);
    const maxBits = dataCap * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let val = 0;
      for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
      dataCodewords.push(val);
    }
    const padBytes = [0xec, 0x11];
    let pIdx = 0;
    while (dataCodewords.length < dataCap) {
      dataCodewords.push(padBytes[pIdx & 1]);
      pIdx++;
    }

    // Split into blocks & compute ECC
    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < g1Blocks; i++) {
      const blk = dataCodewords.slice(offset, offset + g1Data);
      offset += g1Data;
      blocks.push(blk);
      ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
    }
    for (let i = 0; i < g2Blocks; i++) {
      const blk = dataCodewords.slice(offset, offset + g2Data);
      offset += g2Data;
      blocks.push(blk);
      ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
    }

    // Interleave data and EC codewords
    const finalBytes = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of blocks) {
        if (i < blk.length) finalBytes.push(blk[i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const ec of ecBlocks) {
        finalBytes.push(ec[i]);
      }
    }

    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));

    const setFunc = (r, c, dark) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      modules[r][c] = dark;
      isFunc[r][c] = true;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          setFunc(r, c, dist !== 2 && dist !== 4);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const pos = QR_ALIGN[version] || [];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const cr = pos[i], cc = pos[j];
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    // Reserve format info & dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i++) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
    setFunc(size - 8, 8, true);

    // Version info for version >= 7
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const vBits = (version << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const dark = ((vBits >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(a, b, dark);
        setFunc(b, a, dark);
      }
    }

    // Place data bits with mask 0 ((r + c) % 2 === 0)
    const bitSeq = [];
    for (const byte of finalBytes) {
      for (let i = 7; i >= 0; i--) bitSeq.push((byte >>> i) & 1);
    }
    let bitIdx = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = (((right + 1) & 2) === 0);
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!isFunc[r][c]) {
            const bit = bitIdx < bitSeq.length ? bitSeq[bitIdx++] === 1 : false;
            const mask = ((r + c) % 2) === 0;
            modules[r][c] = bit !== mask;
          }
        }
      }
    }

    // Format bits for ECC Level L (01) + Mask 0 (000) => data = 0b01000 = 8
    const fmtData = (0b01 << 3) | 0b000;
    let fmtRem = fmtData;
    for (let i = 0; i < 10; i++) fmtRem = (fmtRem << 1) ^ ((fmtRem >>> 9) * 0x537);
    const fmtBits = ((fmtData << 10) | fmtRem) ^ 0x5412;

    for (let i = 0; i <= 5; i++) modules[8][i] = ((fmtBits >>> (14 - i)) & 1) === 1;
    modules[8][7] = ((fmtBits >>> 8) & 1) === 1;
    modules[8][8] = ((fmtBits >>> 7) & 1) === 1;
    modules[7][8] = ((fmtBits >>> 6) & 1) === 1;
    for (let i = 9; i < 15; i++) modules[14 - i][8] = ((fmtBits >>> (14 - i)) & 1) === 1;
    for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = ((fmtBits >>> i) & 1) === 1;
    for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = ((fmtBits >>> (14 - i)) & 1) === 1;

    return { version, size, modules };
  }

  function renderQRToCanvas(canvas, text, pixelSize) {
    const qr = generateQRMatrix(text);
    const quiet = 4;
    const total = qr.size + quiet * 2;
    const targetPx = pixelSize || 240;
    const scale = Math.max(2, Math.floor(targetPx / total));
    const dim = total * scale;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = "#0B111A";
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
    return qr;
  }

  // ==========================================================================
  // 2. ENCODEUR / DÉCODEUR #sync= (iPad <-> iPhone)
  // ==========================================================================
  function toBase64Url(str) {
    let b64;
    if (typeof Buffer !== "undefined") {
      b64 = Buffer.from(str, "utf8").toString("base64");
    } else {
      b64 = btoa(unescape(encodeURIComponent(str)));
    }
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(b64u) {
    let b64 = String(b64u).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    if (typeof Buffer !== "undefined") {
      return Buffer.from(b64, "base64").toString("utf8");
    }
    return decodeURIComponent(escape(atob(b64)));
  }

  function encodeSyncPayload(rawData, maxEncodedLen) {
    const limit = maxEncodedLen || 760;
    const d = rawData || {};
    const compactJournal = Array.isArray(d.journal)
      ? d.journal.slice(0, 5).map(e => ({
          id: e.id,
          ts: e.ts,
          instId: e.instId,
          side: e.side,
          price: e.price,
          reason: String(e.reason || "").slice(0, 80)
        }))
      : [];

    const compactSetups = Array.isArray(d.privateSetups)
      ? d.privateSetups.slice(0, 10).map(s => ({
          id: String(s.id || "").slice(0, 24),
          i: String(s.instId || "BTC-USDT-SWAP"),
          d: String(s.direction || "HAUSSIER").toUpperCase() === "BAISSIER" ? "B" : "H",
          z1: Number(s.zoneMin),
          z2: (s.zoneMax !== null && s.zoneMax !== undefined && Number.isFinite(Number(s.zoneMax))) ? Number(s.zoneMax) : null,
          inv: Number(s.invalidation),
          tp: Number(s.target),
          r: Number(s.riskBudgetEur) || 50,
          n: String(s.note || "").slice(0, 60)
        }))
      : [];

    const payload = {
      v: 1,
      p: d.positions && typeof d.positions === "object" ? d.positions : {},
      d: d.drawings && typeof d.drawings === "object" ? d.drawings : {},
      f: Array.isArray(d.favorites) ? d.favorites.slice(0, 12) : [],
      fl: d.flags && typeof d.flags === "object" ? d.flags : {},
      j: compactJournal
    };
    if (d.mode === "debutant" || d.mode === "pro") {
      payload.m = d.mode === "debutant" ? "d" : "p";
    }
    if (compactSetups.length > 0) {
      payload.ps = compactSetups;
    }

    const compactClosed = Array.isArray(d.closedTrades)
      ? d.closedTrades.slice(-15).map(t => ({
          id: String(t.id || "").slice(0, 24),
          i: String(t.instId || "BTC-USDT-SWAP"),
          s: String(t.side || "LONG").toUpperCase() === "SHORT" ? "S" : "L",
          e: Number.isFinite(Number(t.entry)) ? Number(t.entry) : null,
          x: Number.isFinite(Number(t.exit)) ? Number(t.exit) : null,
          p: Number(Number(t.pnlUsd ?? t.pnl ?? 0).toFixed(2)),
          r: (t.riskEur !== null && t.riskEur !== undefined && Number.isFinite(Number(t.riskEur))) ? Number(Number(t.riskEur).toFixed(2)) : null,
          t: Number(t.closedAt) || Date.now()
        }))
      : [];
    if (compactClosed.length > 0) {
      payload.ct = compactClosed;
    }

    let encoded = toBase64Url(JSON.stringify(payload));
    let truncated = false;

    if (encoded.length > limit && payload.j.length > 0) {
      payload.j = [];
      encoded = toBase64Url(JSON.stringify(payload));
      truncated = true;
    }
    if (encoded.length > limit && Object.keys(payload.d).length > 0) {
      // Keep only up to 4 drawings per asset
      const trimmedD = {};
      for (const k of Object.keys(payload.d)) {
        if (Array.isArray(payload.d[k])) trimmedD[k] = payload.d[k].slice(-4);
      }
      payload.d = trimmedD;
      encoded = toBase64Url(JSON.stringify(payload));
      truncated = true;
    }
    if (encoded.length > limit && Array.isArray(payload.ps) && payload.ps.length > 0) {
      payload.ps = payload.ps.slice(0, 5).map(s => Object.assign({}, s, { n: "" }));
      encoded = toBase64Url(JSON.stringify(payload));
      truncated = true;
    }
    if (encoded.length > limit && Array.isArray(payload.ct) && payload.ct.length > 5) {
      payload.ct = payload.ct.slice(-5);
      encoded = toBase64Url(JSON.stringify(payload));
      truncated = true;
    }
    if (encoded.length > limit && Array.isArray(payload.ct) && payload.ct.length > 0) {
      delete payload.ct;
      encoded = toBase64Url(JSON.stringify(payload));
      truncated = true;
    }

    return {
      encoded,
      hash: "#sync=" + encoded,
      sizeBytes: encoded.length,
      truncated,
      qrCompatible: encoded.length <= 780
    };
  }

  function decodeSyncPayload(input) {
    try {
      if (typeof input !== "string" || !input.trim()) {
        return { ok: false, error: "Code de synchronisation vide." };
      }
      let s = input.trim();
      const idx = s.indexOf("#sync=");
      if (idx >= 0) s = s.slice(idx + 6);
      else if (s.startsWith("sync=")) s = s.slice(5);
      if (!s || s.length > 20000 || !/^[A-Za-z0-9-_]+$/.test(s)) {
        return { ok: false, error: "Format de lien #sync= invalide." };
      }
      const parsed = JSON.parse(fromBase64Url(s));
      if (!parsed || typeof parsed !== "object" || parsed.v !== 1) {
        return { ok: false, error: "Version de synchronisation non reconnue." };
      }
      const decodedSetups = Array.isArray(parsed.ps)
        ? parsed.ps.filter(x => x && typeof x === "object").map(s => ({
            id: String(s.id || ("setup_" + Date.now())),
            instId: String(s.i || s.instId || "BTC-USDT-SWAP"),
            direction: (s.d === "B" || String(s.direction || "").toUpperCase() === "BAISSIER") ? "BAISSIER" : "HAUSSIER",
            zoneMin: Number(s.z1 ?? s.zoneMin),
            zoneMax: (s.z2 !== null && s.z2 !== undefined) ? Number(s.z2) : (s.zoneMax ?? null),
            invalidation: Number(s.inv ?? s.invalidation),
            target: Number(s.tp ?? s.target),
            riskBudgetEur: Number(s.r ?? s.riskBudgetEur) || 50,
            note: String(s.n ?? s.note ?? ""),
            updatedAt: Date.now()
          }))
        : [];
      const decodedMode = parsed.m === "d" || parsed.m === "debutant"
        ? "debutant"
        : (parsed.m === "p" || parsed.m === "pro" ? "pro" : null);

      const decodedClosed = Array.isArray(parsed.ct)
        ? parsed.ct.filter(x => x && typeof x === "object").map((t, idx) => ({
            id: String(t.id || ("ct_sync_" + Date.now() + "_" + idx)),
            instId: String(t.i || t.instId || "BTC-USDT-SWAP"),
            side: (t.s === "S" || String(t.side || "").toUpperCase() === "SHORT") ? "SHORT" : "LONG",
            entry: (t.e !== null && t.e !== undefined && Number.isFinite(Number(t.e))) ? Number(t.e) : null,
            exit: (t.x !== null && t.x !== undefined && Number.isFinite(Number(t.x))) ? Number(t.x) : null,
            fee: 0,
            pnlUsd: Number(t.p ?? t.pnlUsd ?? 0),
            riskEur: (t.r !== null && t.r !== undefined && Number.isFinite(Number(t.r))) ? Number(t.r) : null,
            closedAt: Number(t.t ?? t.closedAt) || Date.now(),
            note: "Synchronisé via #sync=",
            source: "sync"
          }))
        : [];

      return {
        ok: true,
        data: {
          positions: parsed.p && typeof parsed.p === "object" && !Array.isArray(parsed.p) ? parsed.p : {},
          drawings: parsed.d && typeof parsed.d === "object" && !Array.isArray(parsed.d) ? parsed.d : {},
          favorites: Array.isArray(parsed.f) ? parsed.f.filter(x => typeof x === "string") : [],
          flags: parsed.fl && typeof parsed.fl === "object" && !Array.isArray(parsed.fl) ? parsed.fl : {},
          journal: Array.isArray(parsed.j) ? parsed.j : [],
          mode: decodedMode,
          privateSetups: decodedSetups,
          closedTrades: decodedClosed
        }
      };
    } catch (e) {
      return { ok: false, error: "Impossible de décoder le lien de synchronisation." };
    }
  }

  // ==========================================================================
  // 3. CONTRÔLE EXPRESS 4 POINTS AVANT ENTRÉE
  // ==========================================================================
  function calcSingleRisk(pos) {
    if (!pos || !Number.isFinite(Number(pos.entry)) || Number(pos.entry) <= 0) return null;
    const entry = Number(pos.entry);
    const stop = Number.isFinite(Number(pos.stop)) && Number(pos.stop) > 0 ? Number(pos.stop) : null;
    const margin = Number.isFinite(Number(pos.margin)) && Number(pos.margin) > 0 ? Number(pos.margin) : null;
    const lev = Number.isFinite(Number(pos.leverage)) && Number(pos.leverage) > 0 ? Number(pos.leverage) : 1;
    if (stop === null || margin === null) return null;
    return margin * lev * (Math.abs(entry - stop) / entry);
  }

  function computeExpressCheck(opts) {
    const o = opts || {};
    const baseCap = Number.isFinite(Number(o.ceilingEur)) && Number(o.ceilingEur) > 0 ? Number(o.ceilingEur) : 100;
    const capitalEur = Number.isFinite(Number(o.capitalEur)) && Number(o.capitalEur) > 0 ? Number(o.capitalEur) : null;
    const cap = capitalEur !== null ? Number(Math.min(capitalEur * 0.01, baseCap).toFixed(2)) : baseCap;
    const cur = o.currentPos || null;
    const curInst = o.currentInstId || "";
    const allPos = (o.allPositions && typeof o.allPositions === "object") ? o.allPositions : {};
    const macroEvents = Array.isArray(o.macroEvents) ? o.macroEvents : [];
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const capSuffix = capitalEur !== null ? (cap + " € [min(1 %, " + baseCap + " €)]") : (cap + " €");

    // Point 1: Risque au stop vs plafond min(1 % capital, 100 €)
    let riskUsdc = null;
    let riskStatus = "neutral";
    let riskLabel = "Aucune position / stop manquant";
    if (cur && Number.isFinite(Number(cur.entry)) && Number(cur.entry) > 0) {
      if (!Number.isFinite(Number(cur.stop)) || Number(cur.stop) <= 0) {
        riskStatus = "warn";
        riskLabel = "Stop manquant";
      } else if (!Number.isFinite(Number(cur.margin)) || Number(cur.margin) <= 0) {
        riskStatus = "neutral";
        riskLabel = "Marge non renseignée";
      } else {
        riskUsdc = calcSingleRisk(cur);
        if (riskUsdc <= cap) {
          riskStatus = "ok";
          riskLabel = "Sous plafond (" + riskUsdc.toFixed(2) + " / " + capSuffix + ")";
        } else {
          riskStatus = "danger";
          riskLabel = "Au-dessus du plafond (" + riskUsdc.toFixed(2) + " / " + capSuffix + ")";
        }
      }
    }

    // Point 2: Ratio R/R
    let rr = null;
    let rrStatus = "neutral";
    let rrLabel = "n.d. (Stop ou TP manquant)";
    if (cur && Number.isFinite(Number(cur.entry)) && Number(cur.entry) > 0 &&
        Number.isFinite(Number(cur.stop)) && Number(cur.stop) > 0 &&
        Number.isFinite(Number(cur.tp)) && Number(cur.tp) > 0) {
      const sd = Math.abs(Number(cur.entry) - Number(cur.stop));
      const td = Math.abs(Number(cur.tp) - Number(cur.entry));
      if (sd > 0 && td > 0) {
        rr = td / sd;
        rrStatus = rr >= 1.5 ? "ok" : "warn";
        rrLabel = "1 : " + rr.toFixed(2) + (rr >= 1.5 ? " (≥ 1,5)" : " (< 1,5)");
      }
    }

    // Point 3: Corrélation & exposition cumulée
    const merged = Object.assign({}, allPos);
    if (curInst && cur && Number.isFinite(Number(cur.entry)) && Number(cur.entry) > 0) {
      merged[curInst] = cur;
    }
    const entries = Object.entries(merged).filter(([, p]) => p && Number.isFinite(Number(p.entry)) && Number(p.entry) > 0);
    let totalRiskUsdc = 0;
    let totalNotionalUsdc = 0;
    let maxDeclaredLev = 0;
    const bySide = { LONG: [], SHORT: [] };
    for (const [sym, p] of entries) {
      const r = calcSingleRisk(p);
      if (r !== null) totalRiskUsdc += r;
      const pLev = Number.isFinite(Number(p.leverage)) && Number(p.leverage) > 0 ? Number(p.leverage) : 1;
      if (pLev > maxDeclaredLev) maxDeclaredLev = pLev;
      if (Number.isFinite(Number(p.margin)) && Number(p.margin) > 0) {
        totalNotionalUsdc += Number(p.margin) * pLev;
      }
      const side = String(p.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG";
      bySide[side].push(sym.replace("-USDT-SWAP", ""));
    }
    const curSide = cur && String(cur.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG";
    const sameSideAssets = cur ? bySide[curSide] : (bySide.LONG.length >= bySide.SHORT.length ? bySide.LONG : bySide.SHORT);
    let corrStatus = "ok";
    let corrLabel = "Exposition cumulée : " + totalRiskUsdc.toFixed(2) + " USDC (" + entries.length + " pos.)";
    if (totalRiskUsdc > cap) {
      corrStatus = "danger";
      corrLabel = "Risque cumulé > " + cap + " € (" + totalRiskUsdc.toFixed(2) + " USDC · " + entries.length + " pos.)";
    } else if (sameSideAssets.length >= 2) {
      corrStatus = "warn";
      corrLabel = sameSideAssets.length + " actifs même sens (" + sameSideAssets.join(", ") + ") · " + totalRiskUsdc.toFixed(2) + " USDC";
    }

    // Point 4: Annonces éco < 24 h
    const upcoming = macroEvents
      .filter(e => e && Number.isFinite(e.ts) && e.ts >= nowMs - 1800000 && e.ts <= nowMs + 86400000)
      .sort((a, b) => a.ts - b.ts);
    let macroStatus = "ok";
    let macroLabel = "Aucune annonce enregistrée dans les 24 h";
    if (upcoming.length > 0) {
      macroStatus = "warn";
      macroLabel = upcoming.length + " annonce(s) < 24 h · prochaine : " + (upcoming[0].type || "Annonce");
    }

    // Point 5: Contrôle explicite du levier effectif <= 1x (limite PRISM > 1x)
    const curLev = (cur && Number.isFinite(Number(cur.leverage)) && Number(cur.leverage) > 0) ? Number(cur.leverage) : null;
    const effectiveLeverage = (capitalEur !== null && totalNotionalUsdc > 0)
      ? Number((totalNotionalUsdc / capitalEur).toFixed(4))
      : (curLev !== null ? curLev : (maxDeclaredLev > 0 ? maxDeclaredLev : null));
    const maxLevObserved = Math.max(curLev || 0, maxDeclaredLev || 0, effectiveLeverage || 0);
    let levStatus = "neutral";
    let levLabel = "Aucune position (plafond ≤ 1×)";
    let vetoActive = false;
    if (entries.length > 0) {
      if (maxLevObserved > 1) {
        levStatus = "danger";
        vetoActive = true;
        levLabel = "Levier > 1× (" + Number(maxLevObserved.toFixed(2)) + "×) — limite PRISM au-dessus de 1×";
      } else {
        levStatus = "ok";
        levLabel = "Conforme ≤ 1× (" + Number((maxLevObserved || 1).toFixed(2)) + "×)";
      }
    }

    return {
      risk: { status: riskStatus, label: riskLabel, riskUsdc, ceilingEur: cap },
      rr: { status: rrStatus, label: rrLabel, value: rr },
      correlation: { status: corrStatus, label: corrLabel, totalRiskUsdc, openCount: entries.length, sameSideAssets },
      macro: { status: macroStatus, label: macroLabel, upcomingCount: upcoming.length, nextEvent: upcoming[0] || null },
      leverage: { status: levStatus, label: levLabel, value: maxLevObserved || null, effectiveLeverage, vetoActive },
      ceilingEur: cap,
      baseCeilingEur: baseCap,
      capitalEur
    };
  }

  // ==========================================================================
  // 4. DÉCOUPE REPLAY ZÉRO FUITE FUTURE
  // ==========================================================================
  function sliceReplayCandles(candles, index) {
    if (!Array.isArray(candles) || candles.length === 0) return [];
    const clamped = Math.max(0, Math.min(candles.length - 1, Math.floor(index)));
    return candles.slice(0, clamped + 1);
  }

  function filterCandlesUpToTime(candles, maxTimeSec) {
    if (!Array.isArray(candles) || !Number.isFinite(maxTimeSec)) return [];
    return candles.filter(c => c && Number.isFinite(c.time) && c.time <= maxTimeSec);
  }

  // ==========================================================================
  // 5. ANALYSE CARNET D'ORDRES OKX (MURS BID/ASK)
  // ==========================================================================
  // Correctif ctVal v02 (proposition, non appliquée) : classification de l'instrument et multiplicateur.
  // - instId absent : multiplicateur 1, statut "non_precise" (compatibilité avec un appel sans option).
  // - "-SWAP" linéaire (USDT/USDC) : prix x taille x ctVal x ctMult.
  // - "-USD-SWAP" inverse : taille x ctVal x ctMult (ctVal en USD par contrat), parts et murs classés sur la taille.
  // - FUTURES hors "-SWAP" (X-Perp "..._UM_XPERP-...", datés "..._UM-AAMMJJ" linéaires, datés "...-USD-AAMMJJ" inverses) : dérivés.
  // - sinon : spot, multiplicateur 1.
  // - dérivé dont ctVal (ou ctMult) est absent / invalide, ou FUTURES de forme inconnue : notionnel indisponible (null).
  function toPositiveNumber(x) {
    const v = (typeof x === "number") ? x : ((typeof x === "string" && x.trim() !== "") ? Number(x) : NaN);
    return (Number.isFinite(v) && v > 0) ? v : null;
  }

  function classifyContractInst(instId) {
    const id = (instId === null || instId === undefined) ? "" : String(instId).trim().toUpperCase();
    if (!id) return { id, cls: "non_precise" };
    if (id.endsWith("-SWAP")) return { id, cls: /-USD-SWAP$/.test(id) ? "swap_inverse" : "swap_lineaire" };
    if (/_UM[_-]/.test(id)) return { id, cls: "futures_lineaire" };
    if (/^[A-Z0-9]+-USD-\d{6}$/.test(id)) return { id, cls: "futures_inverse" };
    if (/-\d{6}$/.test(id)) return { id, cls: "futures_inconnu" };
    return { id, cls: "spot" };
  }

  function resolveBookCtMultiplier(instId, ctVal, ctMult) {
    const c = classifyContractInst(instId);
    if (c.cls === "non_precise" || c.cls === "spot") {
      return { kind: c.cls, mult: 1, available: true, inverse: false };
    }
    if (c.cls === "futures_inconnu") {
      return { kind: "futures_forme_inconnue", mult: null, available: false, inverse: false };
    }
    const inverse = (c.cls === "swap_inverse" || c.cls === "futures_inverse");
    const v = toPositiveNumber(ctVal);
    const mGiven = !(ctMult === undefined || ctMult === null || ctMult === "");
    const m = mGiven ? toPositiveNumber(ctMult) : 1;
    if (v === null || m === null) {
      return { kind: c.cls + "_ctval_indisponible", mult: null, available: false, inverse };
    }
    return { kind: c.cls, mult: v * m, available: true, inverse };
  }

  function analyzeOrderBook(bookData, opts) {
    const o = opts || {};
    const m = resolveBookCtMultiplier(o.instId, o.ctVal, o.ctMult);
    const na = !m.available;
    const meta = { ctValApplied: m.mult, notionalUnavailable: na, notionalStatus: m.kind };
    const invalid = () => Object.assign({ valid: false, bidPct: 50, askPct: 50, spreadPct: null, topBids: [], topAsks: [], totalBidUsd: na ? null : 0, totalAskUsd: na ? null : 0 }, meta);
    if (!bookData || !Array.isArray(bookData.bids) || !Array.isArray(bookData.asks)) return invalid();
    const parseSide = (rows) => rows.map(r => {
      const px = Number(r[0]);
      const sz = Number(r[1]);
      // rawNotional = prix x taille : sert au classement des murs et aux parts en %,
      // invariant par le facteur ctVal (constant pour un instrument donné).
      return (Number.isFinite(px) && Number.isFinite(sz) && px > 0 && sz > 0)
        ? { price: px, size: sz, rawNotional: m.inverse ? sz : px * sz, notional: na ? null : (m.inverse ? sz : px * sz) * m.mult }
        : null;
    }).filter(Boolean);

    const bids = parseSide(bookData.bids);
    const asks = parseSide(bookData.asks);
    if (!bids.length || !asks.length) return invalid();

    const rawBid = bids.reduce((s, x) => s + x.rawNotional, 0);
    const rawAsk = asks.reduce((s, x) => s + x.rawNotional, 0);
    const total = rawBid + rawAsk;
    const bidPct = total > 0 ? (rawBid / total) * 100 : 50;
    const askPct = 100 - bidPct;
    const totalBidUsd = na ? null : rawBid * m.mult;
    const totalAskUsd = na ? null : rawAsk * m.mult;
    const bestBid = bids[0].price;
    const bestAsk = asks[0].price;
    const spreadPct = bestBid > 0 ? ((bestAsk - bestBid) / bestBid) * 100 : null;

    const strip = (x) => ({ price: x.price, size: x.size, notional: x.notional });
    const topBids = bids.slice().sort((a, b) => b.rawNotional - a.rawNotional).slice(0, 3).map(strip);
    const topAsks = asks.slice().sort((a, b) => b.rawNotional - a.rawNotional).slice(0, 3).map(strip);

    return Object.assign({ valid: true, bidPct, askPct, spreadPct, bestBid, bestAsk, topBids, topAsks, totalBidUsd, totalAskUsd }, meta);
  }

  return {
    generateQRMatrix,
    renderQRToCanvas,
    encodeSyncPayload,
    decodeSyncPayload,
    computeExpressCheck,
    sliceReplayCandles,
    filterCandlesUpToTime,
    analyzeOrderBook,
    resolveBookCtMultiplier,
    classifyContractInst
  };
});
