
import asyncio, json, sys, subprocess, time, urllib.request
from playwright.async_api import async_playwright

PORT = 8765
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd="/workspace/prism/ghpages_prism_terminal", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
BASE = f"http://127.0.0.1:{PORT}/index.html"
TFS = ["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]
results = []

def rec(name, ok, detail=""):
    results.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + (" — " + str(detail) if detail else ""), flush=True)

HOOK = """
window.__wsSent = [];
(function(){ const O = window.WebSocket; function W(u, p){ const s = p ? new O(u, p) : new O(u); const send = s.send.bind(s); s.send = function(d){ try { window.__wsSent.push(String(d)); } catch(e){} return send(d); }; return s; } W.prototype = O.prototype; W.OPEN=O.OPEN; W.CLOSED=O.CLOSED; W.CONNECTING=O.CONNECTING; W.CLOSING=O.CLOSING; window.WebSocket = W; })();
window.__chartData = [];
"""

async def run_ctx(browser, label, viewport, theme, offline=False):
    ctx = await browser.new_context(viewport=viewport, locale="fr-FR")
    await ctx.add_init_script(HOOK)
    page = await ctx.new_page()
    errors, reqs = [], []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("request", lambda r: reqs.append(r.url) if "okx.com" in r.url and "candles" in r.url else None)
    if offline:
        await ctx.route("**/*okx.com/**", lambda route: route.abort())
    await page.goto(BASE, wait_until="load")
    await page.wait_for_timeout(6000)
    if theme == "light":
        tb = page.locator("#v170ThemeBtn")
        if await tb.count() and await tb.first.is_visible():
            await tb.first.click(); await page.wait_for_timeout(800)
    if not offline:
        # Vue d'ensemble (accueil v1.7+) visible par défaut ; testée avant de basculer au graphique complet
        pass
    if offline:
        body = await page.inner_text("body")
        rec(f"[{label}] mode hors ligne : page rendue sans crash, message honnête", ("Erreur OKX" in body or "indisponible" in body or "Hors ligne" in body or "Reconnexion" in body or "Polling" in body), "")
        rec(f"[{label}] mode hors ligne : 0 erreur JS non gérée", not any(e.startswith("pageerror") for e in errors), [e for e in errors if e.startswith("pageerror")][:3])
        await ctx.close(); return
    HOME_RES = []
    hb = page.locator("[data-v190h-tf]")
    cnt = await hb.count()
    labels = [await hb.nth(i).get_attribute("data-v190h-tf") for i in range(cnt)]
    rec(f"[{label}] Vue d'ensemble : boutons unités", labels == TFS, labels)
    for tf in TFS if cnt else []:
        n0 = len(reqs)
        b = page.locator(f"[data-v190h-tf='{tf}']")
        await b.scroll_into_view_if_needed(); await b.click()
        await page.wait_for_timeout(3500)
        pressed = await page.locator(f"[data-v190h-tf='{tf}']").get_attribute("aria-pressed")
        new = reqs[n0:]
        want = "bar=5m" if tf == "10m" else f"bar={tf}"
        got = any(want in u for u in new)
        note = await page.locator(".v190h-tf-note").count()
        canv = await page.locator("#v200HomeLwcCanvas canvas, .v190h-svg").count()
        ok = pressed == "true" and got and canv > 0 and ((note > 0) == (tf == "10m")) and not any("bar=10m" in u for u in new)
        rec(f"[{label}] Vue d'ensemble {tf}", ok, f"pressed={pressed} REST {want}={got} rendu={canv} note={note}")
    sub = page.locator("[data-v190h-sub='live']")
    if await sub.count():
        await sub.click(); await page.wait_for_timeout(3000)
    lb = page.locator("[data-v190-tf]")
    cnt = await lb.count()
    labels = [await lb.nth(i).get_attribute("data-v190-tf") for i in range(cnt)]
    rec(f"[{label}] Trade en Direct : boutons unités", labels == TFS, labels)
    for tf in TFS if cnt else []:
        n0 = len(reqs)
        b = page.locator(f"[data-v190-tf='{tf}']")
        await b.scroll_into_view_if_needed(); await b.click()
        await page.wait_for_timeout(3500)
        pressed = await page.locator(f"[data-v190-tf='{tf}']").get_attribute("aria-pressed")
        new = reqs[n0:]
        want = "bar=5m" if tf == "10m" else f"bar={tf}"
        got = any(want in u for u in new)
        if not got:  # rafraîchissement périodique en cours (data.loading) : on laisse finir puis on re-clique une fois
            await page.wait_for_timeout(4000); n1 = len(reqs)
            await page.locator(f"[data-v190-tf='{tf}']").click(); await page.wait_for_timeout(4000)
            new = new + reqs[n1:]
            got = any(want in u for u in new)
            if not got and tf == "4H":
                # 4H est déjà chargé en tâche de fond (corrélation) sur les autres unités : vérifier le recalcul affiché
                got = "Unité 4 h" in await page.inner_text("body")
        txt = await page.inner_text("body")
        lbl_ok = ("10 min (2×5m)" in txt) if tf == "10m" else True
        ok = pressed == "true" and got and lbl_ok and not any("bar=10m" in u for u in new)
        rec(f"[{label}] Trade en Direct {tf}", ok, f"pressed={pressed} REST {want}={got} libellé2x5m={lbl_ok}")
    sw = await page.evaluate("document.documentElement.scrollWidth")
    rec(f"[{label}] accueil : pas de débordement horizontal", sw <= viewport["width"] + 2, f"scrollWidth={sw}")
    await page.screenshot(path=f"/workspace/prism_v201_shots/{label}_accueil.png")
    cb = page.locator("#v170ClassicBtn")
    if await cb.count():
        await cb.scroll_into_view_if_needed(); await cb.click(); await page.wait_for_timeout(2000)
    ob = page.locator("#v141OpenChartBtn")
    if await ob.count() and await ob.first.is_visible():
        await ob.first.click(); await page.wait_for_timeout(2500)
    # main chart
    for tf in TFS:
        n0 = len(reqs)
        btn = page.locator(f"#tfPills .pill[data-tf='{tf}']")
        await btn.scroll_into_view_if_needed()
        await btn.click()
        await page.wait_for_timeout(3500)
        active = await page.locator("#tfPills .pill.active").get_attribute("data-tf")
        new = reqs[n0:]
        want = "bar=5m" if tf == "10m" else f"bar={tf}"
        got = any(want in u for u in new)
        bad10 = tf == "10m" and any("bar=10m" in u for u in new)
        canvas = await page.locator("#mainChart canvas").count()
        note_hidden = await page.locator("#tf201Note").evaluate("e => e.classList.contains('hidden')")
        note_ok = (not note_hidden) if tf == "10m" else note_hidden
        saved = await page.evaluate("localStorage.getItem('prism_v201_main_tf')")
        sent = await page.evaluate("window.__wsSent")
        sub = "candle5m" if tf == "10m" else "candle" + tf
        ws_ok = any(('"channel":"' + sub + '"') in s and '"subscribe"' in s for s in sent[-12:])
        ok = active == tf and got and not bad10 and canvas > 0 and note_ok and saved == tf
        rec(f"[{label}] graphique principal {tf}", ok, f"actif={active} REST {want}={got} canvas={canvas} note_ok={note_ok} pref={saved} ws {sub} envoyé={ws_ok}")
    # reload preference
    await page.reload(wait_until="load"); await page.wait_for_timeout(5000)
    cb = page.locator("#v170ClassicBtn")
    if await cb.count():
        await cb.click(); await page.wait_for_timeout(3000)
    act = await page.locator("#tfPills .pill.active").get_attribute("data-tf")
    rec(f"[{label}] préférence unité restaurée après rechargement (1D)", act == "1D", act)
    # layout checks
    sw = await page.evaluate("document.documentElement.scrollWidth")
    rec(f"[{label}] pas de débordement horizontal", sw <= viewport["width"] + 2, f"scrollWidth={sw}")
    if theme == "light" and await page.evaluate("document.documentElement.getAttribute('data-theme')") != "light":
        tb = page.locator("#v170ThemeBtn")
        if await tb.count() and await tb.first.is_visible():
            await tb.first.click(); await page.wait_for_timeout(800)  # le thème v1.7 n'est pas persisté au rechargement
    th = await page.evaluate("document.documentElement.getAttribute('data-theme')")
    if theme == "light": rec(f"[{label}] thème clair actif", th == "light", th)
    real_errors = [e for e in errors if "net::ERR" not in e and "Failed to load resource" not in e]
    rec(f"[{label}] 0 erreur console", len(real_errors) == 0, real_errors[:5])
    await page.screenshot(path=f"/workspace/prism_v201_shots/{label}.png", full_page=False)
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)
        await run_ctx(browser, "desktop-sombre", {"width": 1440, "height": 900}, "dark")
        await run_ctx(browser, "desktop-clair", {"width": 1440, "height": 900}, "light")
        await run_ctx(browser, "mobile-sombre", {"width": 390, "height": 844}, "dark")
        await run_ctx(browser, "hors-ligne", {"width": 1280, "height": 800}, "dark", offline=True)
        await browser.close()
    n_fail = sum(1 for r in results if not r[1])
    print(f"TOTAL {len(results)}  PASS {len(results)-n_fail}  FAIL {n_fail}")

try:
    asyncio.run(main())
finally:
    srv.terminate()
