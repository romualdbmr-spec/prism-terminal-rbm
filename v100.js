/* PRISM Terminal v1.0.1 — Performance Pro, Import CSV OKX, Flux d'ordres avancé (CVD / OI / Liquidations) & Backtest rapide causal (garde-fous PRISM)
 * 100 % factuel et pédagogique : aucun signal d'achat/vente ni conseil en investissement.
 * Universel : navigateur (window.PrismV100) et Node (module.exports) pour tests unitaires.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV100 = factory();
  }
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DISCLAIMER_FR = "Constats factuels et outil pédagogique — aucun conseil en investissement.";
  const BACKTEST_FEE_BASE_PCT = 0.16;
  const BACKTEST_FEE_STRESS_PCT = 0.24;
  const BACKTEST_MIN_TRADES = 30;
  const BACKTEST_MAX_RISK_CAP_EUR = 100;
  const BACKTEST_FUNDING_NOTE_FR = "Funding perpétuel (8 h) non modélisé dans ce simulateur rapide.";
  const BACKTEST_PRISM_NON_VALIDATION_FR = "Simulateur pédagogique uniquement — ne vaut pas validation PRISM (critères C1–C6, DSR/PBO et funding perpétuel 8 h non modélisés).";
  const BACKTEST_DISCLAIMER_FR = "Simulation pédagogique sur bougies fermées OKX (jusqu'à 300 bougies) — ne vaut pas validation PRISM (critères C1–C6, pas de DSR/PBO, funding perpétuel 8 h non modélisé). Les performances passées ne préjugent pas des résultats futurs. Le backtest multi-années viendra avec le Mac Studio.";

  const BANNED_SIGNAL_WORDS = [
    /\bacheter\b/i,
    /\bvendre\b/i,
    /\bsignal\s+d['’]achat\b/i,
    /\bsignal\s+de\s+vente\b/i,
    /\bpr[ée]vision(s)?\b/i,
    /\brecommandation(s)?\b/i,
    /\brecommand[ée](e|s)?\b/i,
    /\bconseil\s+d['’]achat\b/i,
    /\bconseil\s+de\s+vente\b/i,
    /\bentrer\s+maintenant\b/i,
    /\bsortir\s+maintenant\b/i
  ];

  function containsBannedSignalWords(text) {
    const s = String(text || "");
    return BANNED_SIGNAL_WORDS.some((re) => re.test(s));
  }

  function safeNum(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : (fallback === undefined ? null : fallback);
  }

  function formatParisDateTime(tsMs) {
    const d = new Date(Number.isFinite(Number(tsMs)) ? Number(tsMs) : Date.now());
    try {
      const parts = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(d);
      const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
      return get("day") + "/" + get("month") + "/" + get("year") + " " + get("hour") + "h" + get("minute");
    } catch (_) {
      return d.toISOString().slice(0, 16).replace("T", " ");
    }
  }

  function formatCompactUsd(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return "—";
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(2) + " Md$";
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(2) + " M$";
    if (abs >= 1e3) return sign + (abs / 1e3).toFixed(1) + " k$";
    return sign + abs.toFixed(abs >= 100 ? 0 : 2) + " $";
  }

  function normalizeInstId(raw) {
    let s = String(raw || "").trim().toUpperCase();
    if (!s) return "BTC-USDT-SWAP";
    s = s.replace(/\s+/g, "").replace(/\//g, "-");
    if (!s.includes("-")) {
      if (s.endsWith("USDT")) s = s.slice(0, -4) + "-USDT-SWAP";
      else if (s.endsWith("USDC")) s = s.slice(0, -4) + "-USDC-SWAP";
      else s = s + "-USDT-SWAP";
    }
    return s;
  }

  function normalizeSide(raw) {
    const s = String(raw || "").trim().toUpperCase();
    if (s === "SHORT" || s === "S" || s === "SELL" || s === "BAISSIER" || s === "VENTE" || s === "CLOSE_SHORT") {
      return "SHORT";
    }
    return "LONG";
  }

  // =========================================================================
  // 1. PERFORMANCE PRO & HISTORIQUE CLÔTURÉ
  // =========================================================================
  function normalizeClosedTrade(t, idx) {
    if (!t || typeof t !== "object") return null;
    const pnlUsd = safeNum(t.pnlUsd ?? t.pnl ?? t.realizedPnl, null);
    if (pnlUsd === null) return null;
    const entry = safeNum(t.entry ?? t.openPrice, null);
    const exit = safeNum(t.exit ?? t.closePrice, null);
    const fee = safeNum(t.fee, 0);
    const riskEur = safeNum(t.riskEur ?? t.risk, null);
    const closedAt = safeNum(t.closedAt ?? t.ts, Date.now() + (idx || 0));
    return {
      id: String(t.id || ("ct_" + closedAt + "_" + (idx || 0))),
      instId: normalizeInstId(t.instId || t.symbol || "BTC-USDT-SWAP"),
      side: normalizeSide(t.side || t.direction),
      entry: entry !== null && entry > 0 ? entry : null,
      exit: exit !== null && exit > 0 ? exit : null,
      fee: Number.isFinite(fee) ? fee : 0,
      pnlUsd: Number(pnlUsd.toFixed(4)),
      riskEur: riskEur !== null && riskEur > 0 ? Number(riskEur.toFixed(2)) : null,
      closedAt: Math.round(closedAt),
      note: String(t.note || "").slice(0, 120),
      source: String(t.source || "manual")
    };
  }

  function buildClosedTradeFromPosition(pos, exitPrice, feeUsd, closedAt, note) {
    if (!pos || typeof pos !== "object") return null;
    const entry = safeNum(pos.entry, null);
    const exit = safeNum(exitPrice, null);
    if (entry === null || entry <= 0 || exit === null || exit <= 0) return null;
    const side = normalizeSide(pos.side);
    const isLong = side === "LONG";
    const margin = safeNum(pos.margin, null);
    const leverage = safeNum(pos.leverage, 1) || 1;
    const qty = safeNum(pos.qty, null);
    const fee = Math.abs(safeNum(feeUsd, 0) || 0);

    let notional = null;
    let rawPnl = 0;
    if (margin !== null && margin > 0 && leverage > 0) {
      notional = margin * leverage;
      rawPnl = notional * ((exit - entry) / entry) * (isLong ? 1 : -1);
    } else if (qty !== null && qty > 0) {
      notional = qty * entry;
      rawPnl = qty * (exit - entry) * (isLong ? 1 : -1);
    } else {
      return null;
    }

    const stop = safeNum(pos.stop, null);
    let riskEur = null;
    if (stop !== null && stop > 0 && notional !== null && notional > 0) {
      riskEur = notional * Math.abs(entry - stop) / entry;
    }

    const pnlUsd = rawPnl - fee;
    return normalizeClosedTrade({
      id: "ct_" + Date.now() + "_" + Math.floor(Math.random() * 10000),
      instId: pos.instId || "BTC-USDT-SWAP",
      side,
      entry,
      exit,
      fee,
      pnlUsd,
      riskEur,
      closedAt: safeNum(closedAt, Date.now()),
      note: note || "Clôture depuis position locale",
      source: "position_close"
    });
  }

  function computeClosedTradesStats(rawTrades, opts) {
    const options = opts || {};
    const startingCapital = safeNum(options.startingCapital, 0) || 0;
    const valid = (Array.isArray(rawTrades) ? rawTrades : [])
      .map((t, i) => normalizeClosedTrade(t, i))
      .filter(Boolean)
      .sort((a, b) => a.closedAt - b.closedAt);

    if (valid.length === 0) {
      return {
        count: 0,
        wins: 0,
        losses: 0,
        breakeven: 0,
        winRatePct: 0,
        netPnlUsd: 0,
        grossProfitUsd: 0,
        grossLossUsd: 0,
        profitFactor: null,
        profitFactorLabel: "—",
        maxDrawdownUsd: 0,
        maxDrawdownPct: 0,
        expectancyUsd: 0,
        avgRMultiple: null,
        rTradesCount: 0,
        avgWinUsd: 0,
        avgLossUsd: 0,
        bestTrade: null,
        worstTrade: null,
        equityCurve: [{ idx: 0, ts: null, equity: startingCapital, drawdownUsd: 0, instId: "", pnlUsd: 0 }],
        bySymbol: [],
        bySide: {
          LONG: { count: 0, wins: 0, winRatePct: 0, netPnlUsd: 0 },
          SHORT: { count: 0, wins: 0, winRatePct: 0, netPnlUsd: 0 }
        },
        disclaimer: DISCLAIMER_FR
      };
    }

    let wins = 0;
    let losses = 0;
    let breakeven = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    let netPnl = 0;
    let rSum = 0;
    let rCount = 0;
    let bestTrade = valid[0];
    let worstTrade = valid[0];

    let equity = startingCapital;
    let peak = startingCapital;
    let maxDdUsd = 0;
    let maxDdPct = 0;

    const equityCurve = [{ idx: 0, ts: valid[0].closedAt, equity: Number(equity.toFixed(2)), drawdownUsd: 0, instId: "", pnlUsd: 0 }];
    const symMap = {};
    const sideStats = {
      LONG: { count: 0, wins: 0, winRatePct: 0, netPnlUsd: 0 },
      SHORT: { count: 0, wins: 0, winRatePct: 0, netPnlUsd: 0 }
    };

    for (let i = 0; i < valid.length; i++) {
      const tr = valid[i];
      const p = tr.pnlUsd;
      netPnl += p;
      if (p > 0) {
        wins++;
        grossProfit += p;
      } else if (p < 0) {
        losses++;
        grossLoss += Math.abs(p);
      } else {
        breakeven++;
      }

      if (p > bestTrade.pnlUsd) bestTrade = tr;
      if (p < worstTrade.pnlUsd) worstTrade = tr;

      if (tr.riskEur !== null && tr.riskEur > 0) {
        rSum += p / tr.riskEur;
        rCount++;
      }

      equity += p;
      if (equity > peak) peak = equity;
      const ddUsd = Math.max(0, peak - equity);
      if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
      if (peak > 0 && ddUsd > 0) {
        const ddPct = (ddUsd / peak) * 100;
        if (ddPct > maxDdPct) maxDdPct = ddPct;
      }

      equityCurve.push({
        idx: i + 1,
        ts: tr.closedAt,
        equity: Number(equity.toFixed(2)),
        drawdownUsd: Number(ddUsd.toFixed(2)),
        instId: tr.instId,
        pnlUsd: Number(p.toFixed(2))
      });

      const sym = tr.instId.split("-")[0] || tr.instId;
      if (!symMap[tr.instId]) {
        symMap[tr.instId] = { instId: tr.instId, symbol: sym, count: 0, wins: 0, winRatePct: 0, netPnlUsd: 0 };
      }
      symMap[tr.instId].count++;
      if (p > 0) symMap[tr.instId].wins++;
      symMap[tr.instId].netPnlUsd += p;

      const sb = sideStats[tr.side] || sideStats.LONG;
      sb.count++;
      if (p > 0) sb.wins++;
      sb.netPnlUsd += p;
    }

    const count = valid.length;
    const winRatePct = (wins / count) * 100;
    let profitFactor = null;
    let profitFactorLabel = "—";
    if (grossLoss > 0) {
      profitFactor = Number((grossProfit / grossLoss).toFixed(2));
      profitFactorLabel = profitFactor.toFixed(2);
    } else if (grossProfit > 0) {
      profitFactor = null;
      profitFactorLabel = "∞ (0 perte)";
    } else {
      profitFactor = 0;
      profitFactorLabel = "0,00";
    }

    const bySymbol = Object.values(symMap)
      .map((s) => ({
        instId: s.instId,
        symbol: s.symbol,
        count: s.count,
        wins: s.wins,
        winRatePct: Number(((s.wins / s.count) * 100).toFixed(1)),
        netPnlUsd: Number(s.netPnlUsd.toFixed(2))
      }))
      .sort((a, b) => b.count - a.count || b.netPnlUsd - a.netPnlUsd);

    for (const k of ["LONG", "SHORT"]) {
      const s = sideStats[k];
      s.winRatePct = s.count > 0 ? Number(((s.wins / s.count) * 100).toFixed(1)) : 0;
      s.netPnlUsd = Number(s.netPnlUsd.toFixed(2));
    }

    return {
      count,
      wins,
      losses,
      breakeven,
      winRatePct: Number(winRatePct.toFixed(1)),
      netPnlUsd: Number(netPnl.toFixed(2)),
      grossProfitUsd: Number(grossProfit.toFixed(2)),
      grossLossUsd: Number(grossLoss.toFixed(2)),
      profitFactor,
      profitFactorLabel,
      maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
      maxDrawdownPct: Number(maxDdPct.toFixed(2)),
      expectancyUsd: Number((netPnl / count).toFixed(2)),
      avgRMultiple: rCount > 0 ? Number((rSum / rCount).toFixed(2)) : null,
      rTradesCount: rCount,
      avgWinUsd: wins > 0 ? Number((grossProfit / wins).toFixed(2)) : 0,
      avgLossUsd: losses > 0 ? Number((-grossLoss / losses).toFixed(2)) : 0,
      bestTrade,
      worstTrade,
      equityCurve,
      bySymbol,
      bySide: sideStats,
      disclaimer: DISCLAIMER_FR
    };
  }

  function formatPerfSummaryText(stats, nowMs) {
    const s = stats || computeClosedTradesStats([]);
    const lines = [
      "PRISM Terminal · Bilan Performance (100 % local)",
      "Date (Paris) : " + formatParisDateTime(nowMs || Date.now()),
      "Trades clôturés : " + s.count + " (" + s.wins + " gains / " + s.losses + " pertes · Win Rate " + s.winRatePct.toFixed(1) + " %)",
      "PnL net cumulé : " + (s.netPnlUsd >= 0 ? "+" : "") + s.netPnlUsd.toFixed(2) + " USDC",
      "Profit Factor : " + s.profitFactorLabel + " | Drawdown max : -" + s.maxDrawdownUsd.toFixed(2) + " USDC" + (s.maxDrawdownPct > 0 ? " (-" + s.maxDrawdownPct.toFixed(1) + " %)" : ""),
      "Espérance / trade : " + (s.expectancyUsd >= 0 ? "+" : "") + s.expectancyUsd.toFixed(2) + " USDC" + (s.avgRMultiple !== null ? " (" + (s.avgRMultiple >= 0 ? "+" : "") + s.avgRMultiple.toFixed(2) + " R sur " + s.rTradesCount + " trades)" : ""),
      "Gain moyen : +" + s.avgWinUsd.toFixed(2) + " USDC | Perte moyenne : " + s.avgLossUsd.toFixed(2) + " USDC",
      "Long : " + s.bySide.LONG.count + " (" + (s.bySide.LONG.netPnlUsd >= 0 ? "+" : "") + s.bySide.LONG.netPnlUsd.toFixed(2) + " USDC) | Short : " + s.bySide.SHORT.count + " (" + (s.bySide.SHORT.netPnlUsd >= 0 ? "+" : "") + s.bySide.SHORT.netPnlUsd.toFixed(2) + " USDC)",
      DISCLAIMER_FR
    ];
    return lines.join("\n");
  }

  function exportClosedTradesCsv(trades) {
    const esc = (v) => {
      const s = String(v === null || v === undefined ? "" : v);
      return (s.includes(",") || s.includes('"') || s.includes("\n")) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const header = ["Instrument", "Direction", "Open Price", "Close Price", "Fee", "Realized PnL", "Risk EUR", "Close Time", "Note"].join(",");
    const rows = (Array.isArray(trades) ? trades : []).map((t) => [
      t.instId,
      t.side,
      t.entry ?? "",
      t.exit ?? "",
      t.fee ?? 0,
      t.pnlUsd ?? 0,
      t.riskEur ?? "",
      new Date(t.closedAt || Date.now()).toISOString(),
      t.note || ""
    ].map(esc).join(","));
    return [header].concat(rows).join("\n");
  }

  // =========================================================================
  // 2. IMPORT CSV OKX 100 % LOCAL (CLIENT-SIDE)
  // =========================================================================
  function splitCsvLine(line, delim) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function parseNumericCell(raw) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw).trim();
    if (!s || s === "-" || s === "--" || s.toLowerCase() === "n/a") return null;
    // Strip currency suffixes & spaces
    s = s.replace(/(USDT|USDC|USD|EUR|€|\$|\s)/gi, "");
    // Handle French decimal comma when no dot present
    if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
    else s = s.replace(/,/g, "");
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function parseDateCell(raw) {
    if (raw === null || raw === undefined) return Date.now();
    const s = String(raw).trim();
    if (!s) return Date.now();
    if (/^\d{13}$/.test(s)) return Number(s);
    if (/^\d{10}$/.test(s)) return Number(s) * 1000;
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }

  function tradeDedupKey(t) {
    const tsSec = Math.round((Number(t.closedAt) || 0) / 1000);
    const e = t.entry !== null && t.entry !== undefined ? Number(t.entry).toFixed(4) : "x";
    const x = t.exit !== null && t.exit !== undefined ? Number(t.exit).toFixed(4) : "x";
    const p = Number(t.pnlUsd || 0).toFixed(2);
    return [t.instId, t.side, tsSec, e, x, p].join("|");
  }

  function parseOkxCsv(csvText, existingTrades) {
    if (typeof csvText !== "string" || !csvText.trim()) {
      return { imported: [], skipped: 0, duplicates: 0, totalRows: 0, error: "Fichier CSV vide." };
    }
    const clean = csvText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      return { imported: [], skipped: 0, duplicates: 0, totalRows: 0, error: "En-tête ou lignes de données manquantes." };
    }

    // Detect delimiter from header
    const firstLine = lines[0];
    const commaCount = (firstLine.match(/,/g) || []).length;
    const semiCount = (firstLine.match(/;/g) || []).length;
    const delim = semiCount > commaCount ? ";" : ",";

    const headers = splitCsvLine(firstLine, delim).map((h) =>
      h.toLowerCase().replace(/[^a-z0-9]/g, "")
    );

    const findCol = (aliases) => {
      for (const a of aliases) {
        const idx = headers.indexOf(a);
        if (idx >= 0) return idx;
      }
      for (const a of aliases) {
        const idx = headers.findIndex((h) => h.includes(a));
        if (idx >= 0) return idx;
      }
      return -1;
    };

    const colInst = findCol(["instrument", "instid", "symbol", "contract", "pair", "paire", "actif"]);
    const colSide = findCol(["posside", "positionside", "direction", "side", "sens"]);
    const colPnl = findCol(["realizedpnl", "pnl", "netpnl", "realizedprofit", "profit", "pnlusd", "pnlusdc", "pnlusdt", "gainperte"]);
    const colEntry = findCol(["openavgpx", "avgopenpx", "openprice", "entryprice", "entry", "prixentree"]);
    const colExit = findCol(["closeavgpx", "avgclosepx", "closeprice", "exitprice", "exit", "fillpx", "prixsortie"]);
    const colFee = findCol(["fee", "fees", "frais", "commission"]);
    const colTime = findCol(["closetime", "utime", "ctime", "timestamp", "time", "date", "closedat"]);
    const colRisk = findCol(["riskeur", "risk", "risque"]);

    if (colPnl < 0) {
      return { imported: [], skipped: lines.length - 1, duplicates: 0, totalRows: lines.length - 1, error: "Colonne PnL introuvable dans ce CSV." };
    }

    const seen = new Set();
    if (Array.isArray(existingTrades)) {
      for (const ex of existingTrades) {
        const norm = normalizeClosedTrade(ex);
        if (norm) seen.add(tradeDedupKey(norm));
      }
    }

    const imported = [];
    let skipped = 0;
    let duplicates = 0;

    for (let i = 1; i < lines.length; i++) {
      const cells = splitCsvLine(lines[i], delim);
      if (cells.length <= colPnl) {
        skipped++;
        continue;
      }
      const pnlUsd = parseNumericCell(cells[colPnl]);
      if (pnlUsd === null) {
        skipped++;
        continue;
      }
      const instRaw = colInst >= 0 ? cells[colInst] : "BTC-USDT-SWAP";
      const sideRaw = colSide >= 0 ? cells[colSide] : "LONG";
      const entry = colEntry >= 0 ? parseNumericCell(cells[colEntry]) : null;
      const exit = colExit >= 0 ? parseNumericCell(cells[colExit]) : null;
      const fee = colFee >= 0 ? (parseNumericCell(cells[colFee]) || 0) : 0;
      const closedAt = colTime >= 0 ? parseDateCell(cells[colTime]) : (Date.now() + i);
      const riskEur = colRisk >= 0 ? parseNumericCell(cells[colRisk]) : null;

      const tr = normalizeClosedTrade({
        id: "csv_" + closedAt + "_" + i,
        instId: instRaw || "BTC-USDT-SWAP",
        side: sideRaw,
        entry,
        exit,
        fee,
        pnlUsd,
        riskEur,
        closedAt,
        note: "Import CSV OKX",
        source: "okx_csv"
      }, i);

      if (!tr) {
        skipped++;
        continue;
      }

      const key = tradeDedupKey(tr);
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);
      imported.push(tr);
    }

    return {
      imported,
      skipped,
      duplicates,
      totalRows: lines.length - 1,
      error: null
    };
  }

  // =========================================================================
  // 3. FLUX D'ORDRES AVANCÉ OKX (CVD, HISTORIQUE OI, LIQUIDATIONS)
  // =========================================================================
  function computeCvdFromTrades(trades, ctVal) {
    const mult = Number.isFinite(Number(ctVal)) && Number(ctVal) > 0 ? Number(ctVal) : 1;
    if (!Array.isArray(trades) || trades.length === 0) {
      return {
        valid: false,
        tradeCount: 0,
        buyVolUsd: 0,
        sellVolUsd: 0,
        totalVolUsd: 0,
        netDeltaUsd: 0,
        buyPct: 50,
        sellPct: 50,
        statusLabel: "Donnée indisponible",
        series: []
      };
    }

    const sorted = trades
      .map((t) => ({
        px: Number(t.px),
        sz: Number(t.sz),
        side: String(t.side || "").toLowerCase(),
        ts: Number(t.ts) || 0
      }))
      .filter((t) => Number.isFinite(t.px) && t.px > 0 && Number.isFinite(t.sz) && t.sz > 0)
      .sort((a, b) => a.ts - b.ts);

    if (sorted.length === 0) {
      return {
        valid: false,
        tradeCount: 0,
        buyVolUsd: 0,
        sellVolUsd: 0,
        totalVolUsd: 0,
        netDeltaUsd: 0,
        buyPct: 50,
        sellPct: 50,
        statusLabel: "Donnée indisponible",
        series: []
      };
    }

    let buyVolUsd = 0;
    let sellVolUsd = 0;
    let cumDelta = 0;
    const series = [];

    for (const t of sorted) {
      const usd = t.px * t.sz * mult;
      if (t.side === "buy") {
        buyVolUsd += usd;
        cumDelta += usd;
      } else {
        sellVolUsd += usd;
        cumDelta -= usd;
      }
      series.push({ ts: t.ts, cumDelta: Number(cumDelta.toFixed(2)), px: t.px });
    }

    const totalVolUsd = buyVolUsd + sellVolUsd;
    const buyPct = totalVolUsd > 0 ? (buyVolUsd / totalVolUsd) * 100 : 50;
    const sellPct = 100 - buyPct;
    const netDeltaUsd = buyVolUsd - sellVolUsd;
    let statusLabel = "Flux équilibré";
    if (buyPct >= 58) statusLabel = "Flux acheteur dominant";
    else if (sellPct >= 58) statusLabel = "Flux vendeur dominant";

    return {
      valid: true,
      tradeCount: sorted.length,
      buyVolUsd: Number(buyVolUsd.toFixed(2)),
      sellVolUsd: Number(sellVolUsd.toFixed(2)),
      totalVolUsd: Number(totalVolUsd.toFixed(2)),
      netDeltaUsd: Number(netDeltaUsd.toFixed(2)),
      buyPct: Number(buyPct.toFixed(1)),
      sellPct: Number(sellPct.toFixed(1)),
      statusLabel,
      series
    };
  }

  function computeOiHistorySummary(points) {
    const valid = (Array.isArray(points) ? points : [])
      .map((p) => ({
        ts: Number(p.ts) || 0,
        oiUsd: Number(p.oiUsd),
        price: Number(p.price)
      }))
      .filter((p) => Number.isFinite(p.oiUsd) && p.oiUsd > 0)
      .sort((a, b) => a.ts - b.ts);

    if (valid.length === 0) {
      return {
        valid: false,
        pointsCount: 0,
        latestOiUsd: null,
        firstOiUsd: null,
        oiChangePct: null,
        priceChangePct: null,
        regimeLabel: "Donnée OI indisponible",
        regimeTone: "neutral",
        values: []
      };
    }

    const first = valid[0];
    const last = valid[valid.length - 1];
    if (valid.length < 2) {
      return {
        valid: true,
        pointsCount: 1,
        latestOiUsd: last.oiUsd,
        firstOiUsd: first.oiUsd,
        oiChangePct: 0,
        priceChangePct: 0,
        regimeLabel: "Collecte locale en cours (1 point OKX enregistré)",
        regimeTone: "neutral",
        values: valid.map((p) => p.oiUsd)
      };
    }

    const oiChangePct = ((last.oiUsd - first.oiUsd) / first.oiUsd) * 100;
    const priceChangePct = (Number.isFinite(first.price) && first.price > 0 && Number.isFinite(last.price))
      ? ((last.price - first.price) / first.price) * 100
      : 0;

    const oiEps = 0.05;
    const pxEps = 0.05;
    let regimeLabel = "Prix et OI stables sur la fenêtre observée";
    let regimeTone = "neutral";

    if (priceChangePct >= pxEps && oiChangePct >= oiEps) {
      regimeLabel = "Prix ↑ + OI ↑ : nouveaux contrats ouverts dans le mouvement haussier";
      regimeTone = "bull";
    } else if (priceChangePct <= -pxEps && oiChangePct >= oiEps) {
      regimeLabel = "Prix ↓ + OI ↑ : nouveaux contrats ouverts dans le mouvement baissier";
      regimeTone = "bear";
    } else if (priceChangePct >= pxEps && oiChangePct <= -oiEps) {
      regimeLabel = "Prix ↑ + OI ↓ : débouclage de positions courtes (short covering)";
      regimeTone = "warn";
    } else if (priceChangePct <= -pxEps && oiChangePct <= -oiEps) {
      regimeLabel = "Prix ↓ + OI ↓ : débouclage de positions longues (réduction d'exposition)";
      regimeTone = "warn";
    }

    return {
      valid: true,
      pointsCount: valid.length,
      latestOiUsd: last.oiUsd,
      firstOiUsd: first.oiUsd,
      oiChangePct: Number(oiChangePct.toFixed(2)),
      priceChangePct: Number(priceChangePct.toFixed(2)),
      regimeLabel,
      regimeTone,
      values: valid.map((p) => p.oiUsd)
    };
  }

  function computeLiquidationsSummary(liqData, ctVal) {
    const mult = Number.isFinite(Number(ctVal)) && Number(ctVal) > 0 ? Number(ctVal) : 1;
    const details = [];
    if (Array.isArray(liqData)) {
      for (const block of liqData) {
        if (block && Array.isArray(block.details)) {
          for (const d of block.details) details.push(d);
        } else if (block && block.bkPx) {
          details.push(block);
        }
      }
    }

    if (details.length === 0) {
      return {
        valid: false,
        count: 0,
        longLiqUsd: 0,
        shortLiqUsd: 0,
        totalLiqUsd: 0,
        longCount: 0,
        shortCount: 0,
        longPct: 50,
        shortPct: 50,
        dominantLabel: "Aucune liquidation récente",
        recentLevels: []
      };
    }

    let longLiqUsd = 0;
    let shortLiqUsd = 0;
    let longCount = 0;
    let shortCount = 0;
    const parsed = [];

    for (const d of details) {
      const px = Number(d.bkPx);
      const sz = Number(d.sz);
      const ts = Number(d.ts || d.time) || 0;
      if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(sz) || sz <= 0) continue;
      const usd = px * sz * mult;
      const posSideRaw = String(d.posSide || "").toLowerCase();
      const sideRaw = String(d.side || "").toLowerCase();
      // In OKX liquidation-orders: posSide === "long" (or side === "sell" closing a long) => Long liquidated
      const isLongLiq = posSideRaw === "long" || (!posSideRaw && sideRaw === "sell");
      if (isLongLiq) {
        longLiqUsd += usd;
        longCount++;
      } else {
        shortLiqUsd += usd;
        shortCount++;
      }
      parsed.push({
        ts,
        posSide: isLongLiq ? "LONG" : "SHORT",
        price: px,
        usd: Number(usd.toFixed(2))
      });
    }

    if (parsed.length === 0) {
      return {
        valid: false,
        count: 0,
        longLiqUsd: 0,
        shortLiqUsd: 0,
        totalLiqUsd: 0,
        longCount: 0,
        shortCount: 0,
        longPct: 50,
        shortPct: 50,
        dominantLabel: "Aucune liquidation récente",
        recentLevels: []
      };
    }

    parsed.sort((a, b) => b.ts - a.ts);
    const totalLiqUsd = longLiqUsd + shortLiqUsd;
    const longPct = totalLiqUsd > 0 ? (longLiqUsd / totalLiqUsd) * 100 : 50;
    const shortPct = 100 - longPct;
    let dominantLabel = "Liquidations équilibrées";
    if (longPct >= 60) dominantLabel = "Liquidations Long dominantes";
    else if (shortPct >= 60) dominantLabel = "Liquidations Short dominantes";

    return {
      valid: true,
      count: parsed.length,
      longLiqUsd: Number(longLiqUsd.toFixed(2)),
      shortLiqUsd: Number(shortLiqUsd.toFixed(2)),
      totalLiqUsd: Number(totalLiqUsd.toFixed(2)),
      longCount,
      shortCount,
      longPct: Number(longPct.toFixed(1)),
      shortPct: Number(shortPct.toFixed(1)),
      dominantLabel,
      recentLevels: parsed.slice(0, 8)
    };
  }

  // =========================================================================
  // 4. SIMULATEUR DE BACKTEST RAPIDE CAUSAL (ZÉRO FUITE FUTURE)
  // =========================================================================
  function calcEmaSeries(closes, period) {
    const out = new Array(closes.length).fill(null);
    if (closes.length < period || period < 1) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += closes[i];
    let ema = sum / period;
    out[period - 1] = ema;
    const k = 2 / (period + 1);
    for (let i = period; i < closes.length; i++) {
      ema = closes[i] * k + ema * (1 - k);
      out[i] = ema;
    }
    return out;
  }

  function summarizeBacktestTrades(trades, feeKey, pnlKey, rKey, sampleSufficient) {
    let wins = 0;
    let losses = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    let netPnl = 0;
    let rSum = 0;
    let eq = 0;
    let peak = 0;
    let maxDd = 0;
    const equityCurve = [{ idx: 0, equity: 0 }];

    for (let i = 0; i < trades.length; i++) {
      const p = trades[i][pnlKey];
      netPnl += p;
      rSum += trades[i][rKey];
      if (p > 0) {
        wins++;
        grossProfit += p;
      } else if (p < 0) {
        losses++;
        grossLoss += Math.abs(p);
      }
      eq += p;
      if (eq > peak) peak = eq;
      const dd = Math.max(0, peak - eq);
      if (dd > maxDd) maxDd = dd;
      equityCurve.push({ idx: i + 1, equity: Number(eq.toFixed(2)) });
    }

    const tradesCount = trades.length;
    if (!sampleSufficient) {
      return {
        tradesCount,
        wins,
        losses,
        winRatePct: null,
        profitFactor: null,
        profitFactorLabel: "Bloqué (N < " + BACKTEST_MIN_TRADES + ")",
        maxDrawdownEur: null,
        netPnlEur: null,
        expectancyR: null,
        equityCurve: [{ idx: 0, equity: 0 }]
      };
    }

    const winRatePct = tradesCount > 0 ? Number(((wins / tradesCount) * 100).toFixed(1)) : 0;
    let profitFactor = null;
    let profitFactorLabel = "—";
    if (grossLoss > 0) {
      profitFactor = Number((grossProfit / grossLoss).toFixed(2));
      profitFactorLabel = profitFactor.toFixed(2);
    } else if (grossProfit > 0) {
      profitFactor = null;
      profitFactorLabel = "∞ (0 perte)";
    } else if (tradesCount > 0) {
      profitFactor = 0;
      profitFactorLabel = "0,00";
    }

    return {
      tradesCount,
      wins,
      losses,
      winRatePct,
      profitFactor,
      profitFactorLabel,
      maxDrawdownEur: Number(maxDd.toFixed(2)),
      netPnlEur: Number(netPnl.toFixed(2)),
      expectancyR: tradesCount > 0 ? Number((rSum / tradesCount).toFixed(2)) : 0,
      equityCurve
    };
  }

  function runFastBacktest(rawCandles, config) {
    const cfg = config || {};
    const rule = String(cfg.rule || "ema_cross");
    const direction = String(cfg.direction || "BOTH").toUpperCase();
    const stopPct = Math.max(0.2, Math.min(25, safeNum(cfg.stopPct, 2.0) || 2.0));
    const tpPct = Math.max(0.2, Math.min(50, safeNum(cfg.tpPct, 4.0) || 4.0));
    const capitalEur = Math.max(100, Math.min(10000000, safeNum(cfg.capitalEur, 3000) || 3000));
    const defaultRisk = Math.min(Number((capitalEur * 0.01).toFixed(2)), BACKTEST_MAX_RISK_CAP_EUR);
    const requestedRiskEur = Math.max(1, Math.min(10000, safeNum(cfg.riskEur, defaultRisk) || defaultRisk));
    const feePct = Math.max(0, Math.min(2, safeNum(cfg.feePct, BACKTEST_FEE_BASE_PCT) ?? BACKTEST_FEE_BASE_PCT));
    const stressFeePct = Math.max(BACKTEST_FEE_STRESS_PCT, Math.min(2, safeNum(cfg.stressFeePct, BACKTEST_FEE_STRESS_PCT) ?? BACKTEST_FEE_STRESS_PCT));

    // Garde-fous PRISM : risque <= min(1 % capital, 100 €) et levier effectif <= 1x (notionnel <= capital)
    const maxRiskAllowedEur = Number(Math.min(capitalEur * 0.01, BACKTEST_MAX_RISK_CAP_EUR).toFixed(2));
    const riskCapped = requestedRiskEur > maxRiskAllowedEur;
    const effectiveRiskEur = Math.min(requestedRiskEur, maxRiskAllowedEur);
    const rawNotionalEur = effectiveRiskEur / (stopPct / 100);
    const leverageCapped = rawNotionalEur > capitalEur;
    const notionalEur = Number(Math.min(rawNotionalEur, capitalEur).toFixed(2));
    const effectiveLeverage = Number((notionalEur / capitalEur).toFixed(4));
    const effectiveStopRiskEur = Number((notionalEur * (stopPct / 100)).toFixed(2));
    const rDenomEur = effectiveStopRiskEur > 0 ? effectiveStopRiskEur : effectiveRiskEur;

    const guardrailWarnings = [];
    if (riskCapped) {
      guardrailWarnings.push(
        "Risque demandé (" + requestedRiskEur + " €) plafonné à " + maxRiskAllowedEur + " € (min(1 % de " + capitalEur + " €, 100 €))."
      );
    }
    if (leverageCapped) {
      guardrailWarnings.push(
        "Notionnel plafonné au capital déclaré (" + capitalEur + " €) pour respecter un levier effectif ≤ 1× (risque réel au stop : " + effectiveStopRiskEur + " €)."
      );
    }

    // Filtre strict des bougies non fermées (confirm === "1" lorsque confirm est présent)
    let filteredUnclosedCount = 0;
    const rawArr = Array.isArray(rawCandles) ? rawCandles : [];
    const validClosed = [];
    for (let i = 0; i < rawArr.length; i++) {
      const c = rawArr[i];
      if (!c) continue;
      if (c.confirm !== undefined && c.confirm !== null && c.confirm !== "") {
        if (String(c.confirm) !== "1") {
          filteredUnclosedCount++;
          continue;
        }
      }
      const o = Number(c.open);
      const h = Number(c.high);
      const l = Number(c.low);
      const cl = Number(c.close);
      if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(cl)) continue;
      validClosed.push({
        time: Number(c.time) || 0,
        open: o,
        high: h,
        low: l,
        close: cl
      });
    }

    const candles = validClosed
      .sort((a, b) => a.time - b.time)
      .slice(-300);

    if (candles.length < 30) {
      return {
        valid: false,
        error: "Historique insuffisant (minimum 30 bougies fermées OKX).",
        candlesUsed: candles.length,
        filteredUnclosedCount,
        tradesCount: 0,
        wins: 0,
        losses: 0,
        sampleSufficient: false,
        minTradesRequired: BACKTEST_MIN_TRADES,
        sampleWarning: "Échantillon insuffisant : 0 < " + BACKTEST_MIN_TRADES + " trades.",
        winRatePct: null,
        profitFactor: null,
        profitFactorLabel: "—",
        maxDrawdownEur: null,
        netPnlEur: null,
        expectancyR: null,
        feePct,
        stressFeePct,
        stress: {
          feePct: stressFeePct,
          winRatePct: null,
          profitFactor: null,
          profitFactorLabel: "—",
          maxDrawdownEur: null,
          netPnlEur: null,
          expectancyR: null
        },
        fundingModeled: false,
        fundingNote: BACKTEST_FUNDING_NOTE_FR,
        capitalEur,
        requestedRiskEur,
        maxRiskAllowedEur,
        effectiveRiskEur,
        effectiveStopRiskEur,
        notionalEur,
        effectiveLeverage,
        riskCapped,
        leverageCapped,
        guardrailWarnings,
        equityCurve: [{ idx: 0, equity: 0 }],
        trades: [],
        prismValidationDisclaimer: BACKTEST_PRISM_NON_VALIDATION_FR,
        disclaimer: BACKTEST_DISCLAIMER_FR
      };
    }

    const closes = candles.map((c) => c.close);
    const ema9 = calcEmaSeries(closes, 9);
    const ema20 = calcEmaSeries(closes, 20);
    const ema21 = calcEmaSeries(closes, 21);

    const allowLong = direction === "HAUSSIER" || direction === "LONG" || direction === "BOTH" || direction === "LES DEUX";
    const allowShort = direction === "BAISSIER" || direction === "SHORT" || direction === "BOTH" || direction === "LES DEUX";

    const trades = [];
    let openPos = null;
    const startIdx = 22;

    for (let i = startIdx; i < candles.length; i++) {
      const bar = candles[i];

      // 1. Evaluate open position strictly on bars AFTER entryIdx (causal + gap handling at bar.open)
      if (openPos && i > openPos.entryIdx) {
        const isLong = openPos.side === "LONG";
        let slHit = false;
        let tpHit = false;
        let exitPx = null;
        let gapExit = false;

        if (isLong) {
          if (bar.open <= openPos.sl) {
            // Gap défavorable à l'ouverture au-delà du SL : sortie exécutée à bar.open
            slHit = true;
            exitPx = bar.open;
            gapExit = true;
          } else if (bar.open >= openPos.tp) {
            // Gap favorable au-delà du TP : plafonné à openPos.tp (sans biais optimiste)
            tpHit = true;
            exitPx = openPos.tp;
            gapExit = true;
          } else {
            slHit = bar.low <= openPos.sl;
            tpHit = bar.high >= openPos.tp;
            if (slHit) exitPx = openPos.sl;
            else if (tpHit) exitPx = openPos.tp;
          }
        } else {
          if (bar.open >= openPos.sl) {
            // Gap défavorable à l'ouverture au-delà du SL (short) : sortie exécutée à bar.open
            slHit = true;
            exitPx = bar.open;
            gapExit = true;
          } else if (bar.open <= openPos.tp) {
            // Gap favorable au-delà du TP (short) : plafonné à openPos.tp (sans biais optimiste)
            tpHit = true;
            exitPx = openPos.tp;
            gapExit = true;
          } else {
            slHit = bar.high >= openPos.sl;
            tpHit = bar.low <= openPos.tp;
            if (slHit) exitPx = openPos.sl;
            else if (tpHit) exitPx = openPos.tp;
          }
        }

        if (slHit || tpHit) {
          const reason = slHit ? "STOP" : "OBJECTIF";
          const rawRet = isLong ? (exitPx - openPos.entry) / openPos.entry : (openPos.entry - exitPx) / openPos.entry;
          const grossEur = openPos.notionalEur * rawRet;
          const feeBaseEur = openPos.notionalEur * (feePct / 100);
          const feeStressEur = openPos.notionalEur * (stressFeePct / 100);
          const netBaseEur = grossEur - feeBaseEur;
          const netStressEur = grossEur - feeStressEur;
          trades.push({
            side: openPos.side,
            signalIdx: openPos.signalIdx,
            entryIdx: openPos.entryIdx,
            exitIdx: i,
            entryTime: openPos.entryTime,
            exitTime: bar.time,
            entry: openPos.entry,
            exit: exitPx,
            gapExit,
            reason,
            feeBaseEur: Number(feeBaseEur.toFixed(2)),
            feeStressEur: Number(feeStressEur.toFixed(2)),
            pnlEur: Number(netBaseEur.toFixed(2)),
            pnlStressEur: Number(netStressEur.toFixed(2)),
            rMultiple: Number((netBaseEur / rDenomEur).toFixed(2)),
            rMultipleStress: Number((netStressEur / rDenomEur).toFixed(2))
          });
          openPos = null;
        }
      }

      // 2. If flat and at least 2 bars remain (entry on i+1 open, exit evaluated from i+2), check causal trigger on bars <= i
      if (!openPos && i < candles.length - 2) {
        let triggerSide = null;

        if (rule === "ema_cross") {
          if (ema9[i - 1] !== null && ema21[i - 1] !== null && ema9[i] !== null && ema21[i] !== null) {
            if (ema9[i - 1] <= ema21[i - 1] && ema9[i] > ema21[i] && allowLong) triggerSide = "LONG";
            else if (ema9[i - 1] >= ema21[i - 1] && ema9[i] < ema21[i] && allowShort) triggerSide = "SHORT";
          }
        } else if (rule === "breakout_20") {
          let hh = -Infinity;
          let ll = Infinity;
          for (let k = i - 20; k < i; k++) {
            if (candles[k].high > hh) hh = candles[k].high;
            if (candles[k].low < ll) ll = candles[k].low;
          }
          if (bar.close > hh && allowLong) triggerSide = "LONG";
          else if (bar.close < ll && allowShort) triggerSide = "SHORT";
        } else if (rule === "mean_reversion_20") {
          if (ema20[i - 1] !== null && ema20[i] !== null) {
            const devPrev = (candles[i - 1].close - ema20[i - 1]) / ema20[i - 1];
            if (devPrev <= -0.012 && bar.close > candles[i - 1].close && allowLong) triggerSide = "LONG";
            else if (devPrev >= 0.012 && bar.close < candles[i - 1].close && allowShort) triggerSide = "SHORT";
          }
        }

        if (triggerSide) {
          // Exécution réaliste à l'ouverture de la bougie suivante : candles[i + 1].open
          const nextBar = candles[i + 1];
          const entryPx = nextBar.open;
          const isLong = triggerSide === "LONG";
          openPos = {
            side: triggerSide,
            signalIdx: i,
            entryIdx: i + 1,
            entryTime: nextBar.time,
            entry: entryPx,
            sl: isLong ? entryPx * (1 - stopPct / 100) : entryPx * (1 + stopPct / 100),
            tp: isLong ? entryPx * (1 + tpPct / 100) : entryPx * (1 - tpPct / 100),
            notionalEur
          };
        }
      }
    }

    // Close any remaining position at last candle close
    if (openPos) {
      const lastBar = candles[candles.length - 1];
      const isLong = openPos.side === "LONG";
      const rawRet = isLong ? (lastBar.close - openPos.entry) / openPos.entry : (openPos.entry - lastBar.close) / openPos.entry;
      const grossEur = openPos.notionalEur * rawRet;
      const feeBaseEur = openPos.notionalEur * (feePct / 100);
      const feeStressEur = openPos.notionalEur * (stressFeePct / 100);
      const netBaseEur = grossEur - feeBaseEur;
      const netStressEur = grossEur - feeStressEur;
      trades.push({
        side: openPos.side,
        signalIdx: openPos.signalIdx,
        entryIdx: openPos.entryIdx,
        exitIdx: candles.length - 1,
        entryTime: openPos.entryTime,
        exitTime: lastBar.time,
        entry: openPos.entry,
        exit: lastBar.close,
        gapExit: false,
        reason: "FIN_HISTORIQUE",
        feeBaseEur: Number(feeBaseEur.toFixed(2)),
        feeStressEur: Number(feeStressEur.toFixed(2)),
        pnlEur: Number(netBaseEur.toFixed(2)),
        pnlStressEur: Number(netStressEur.toFixed(2)),
        rMultiple: Number((netBaseEur / rDenomEur).toFixed(2)),
        rMultipleStress: Number((netStressEur / rDenomEur).toFixed(2))
      });
    }

    const tradesCount = trades.length;
    const sampleSufficient = tradesCount >= BACKTEST_MIN_TRADES;
    const sampleWarning = sampleSufficient
      ? null
      : "Échantillon insuffisant : " + tradesCount + " < " + BACKTEST_MIN_TRADES + " trades (métriques de performance masquées pour éviter tout biais statistique).";

    const baseStats = summarizeBacktestTrades(trades, "feeBaseEur", "pnlEur", "rMultiple", sampleSufficient);
    const stressStats = summarizeBacktestTrades(trades, "feeStressEur", "pnlStressEur", "rMultipleStress", sampleSufficient);

    return {
      valid: true,
      error: null,
      candlesUsed: candles.length,
      filteredUnclosedCount,
      tradesCount,
      wins: baseStats.wins,
      losses: baseStats.losses,
      sampleSufficient,
      minTradesRequired: BACKTEST_MIN_TRADES,
      sampleWarning,
      winRatePct: baseStats.winRatePct,
      profitFactor: baseStats.profitFactor,
      profitFactorLabel: baseStats.profitFactorLabel,
      maxDrawdownEur: baseStats.maxDrawdownEur,
      netPnlEur: baseStats.netPnlEur,
      expectancyR: baseStats.expectancyR,
      feePct,
      stressFeePct,
      stress: {
        feePct: stressFeePct,
        wins: stressStats.wins,
        losses: stressStats.losses,
        winRatePct: stressStats.winRatePct,
        profitFactor: stressStats.profitFactor,
        profitFactorLabel: stressStats.profitFactorLabel,
        maxDrawdownEur: stressStats.maxDrawdownEur,
        netPnlEur: stressStats.netPnlEur,
        expectancyR: stressStats.expectancyR
      },
      fundingModeled: false,
      fundingNote: BACKTEST_FUNDING_NOTE_FR,
      capitalEur,
      requestedRiskEur,
      maxRiskAllowedEur,
      effectiveRiskEur,
      effectiveStopRiskEur,
      notionalEur,
      effectiveLeverage,
      riskCapped,
      leverageCapped,
      guardrailWarnings,
      equityCurve: baseStats.equityCurve,
      trades,
      prismValidationDisclaimer: BACKTEST_PRISM_NON_VALIDATION_FR,
      disclaimer: BACKTEST_DISCLAIMER_FR
    };
  }

  // =========================================================================
  // 5. RENDU SVG PROPRE & RESPONSIVE (COURBE D'ÉQUITÉ & SPARKLINES)
  // =========================================================================
  function renderSparklineSvg(values, opts) {
    const o = opts || {};
    const w = o.width || 320;
    const h = o.height || 86;
    const padX = 8;
    const padY = 10;
    const arr = (Array.isArray(values) ? values : []).map(Number).filter(Number.isFinite);
    if (arr.length < 2) {
      return '<div class="svg-empty">Courbe affichée dès 2 points disponibles.</div>';
    }

    let min = Math.min(...arr);
    let max = Math.max(...arr);
    if (o.includeZero) {
      min = Math.min(min, 0);
      max = Math.max(max, 0);
    }
    const span = (max - min) || 1;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;

    const pts = arr.map((v, idx) => {
      const x = padX + (idx / (arr.length - 1)) * innerW;
      const y = padY + (1 - (v - min) / span) * innerH;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });

    const linePath = pts.map((p, i) => (i === 0 ? "M" : "L") + p[0] + " " + p[1]).join(" ");
    const baseY = o.includeZero
      ? Number((padY + (1 - (0 - min) / span) * innerH).toFixed(1))
      : (h - padY);
    const areaPath = linePath + " L" + pts[pts.length - 1][0] + " " + baseY + " L" + pts[0][0] + " " + baseY + " Z";

    const lastVal = arr[arr.length - 1];
    const firstVal = arr[0];
    const positive = o.includeZero ? (lastVal >= 0) : (lastVal >= firstVal);
    const stroke = o.stroke || (positive ? "#22c55e" : "#ef4444");
    const fill = o.fill || (positive ? "rgba(34,197,94,0.16)" : "rgba(239,68,68,0.16)");

    const zeroLine = o.includeZero
      ? '<line x1="' + padX + '" y1="' + baseY + '" x2="' + (w - padX) + '" y2="' + baseY + '" stroke="rgba(148,163,184,0.35)" stroke-dasharray="3 3" stroke-width="1"/>'
      : "";

    const lastPt = pts[pts.length - 1];
    return '<svg class="prism-svg-chart" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="' + (o.ariaLabel || "Courbe") + '">'
      + zeroLine
      + '<path d="' + areaPath + '" fill="' + fill + '"/>'
      + '<path d="' + linePath + '" fill="none" stroke="' + stroke + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>'
      + '<circle cx="' + lastPt[0] + '" cy="' + lastPt[1] + '" r="3" fill="' + stroke + '"/>'
      + '</svg>';
  }

  return {
    DISCLAIMER_FR,
    BACKTEST_DISCLAIMER_FR,
    BACKTEST_FEE_BASE_PCT,
    BACKTEST_FEE_STRESS_PCT,
    BACKTEST_MIN_TRADES,
    BACKTEST_FUNDING_NOTE_FR,
    BACKTEST_PRISM_NON_VALIDATION_FR,
    containsBannedSignalWords,
    formatParisDateTime,
    formatCompactUsd,
    normalizeInstId,
    normalizeSide,
    normalizeClosedTrade,
    buildClosedTradeFromPosition,
    computeClosedTradesStats,
    formatPerfSummaryText,
    exportClosedTradesCsv,
    parseOkxCsv,
    computeCvdFromTrades,
    computeOiHistorySummary,
    computeLiquidationsSummary,
    runFastBacktest,
    renderSparklineSvg
  };
}));
