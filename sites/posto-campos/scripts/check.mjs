#!/usr/bin/env node
/**
 * Testes de qualidade do build (dist/) com o Chromium do Playwright:
 *  - sem erros/avisos no console e sem requisições locais quebradas;
 *  - sem rolagem horizontal em 9 larguras de tela;
 *  - links de WhatsApp, Instagram, mapas e âncoras corretos;
 *  - todas as imagens carregadas e com texto alternativo;
 *  - menu mobile abre/fecha (clique e tecla Esc) e navegação por teclado;
 *  - status "aberto/fechado" calculado.
 * Uso: npm test   (o build roda antes)
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4199;
const URL = `http://localhost:${PORT}/`;

const server = spawn(process.execPath, [join(ROOT, "scripts/serve.mjs")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 600));

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };
const browser = await chromium.launch();

try {
  // 1. Larguras de tela
  for (const width of [320, 360, 390, 414, 768, 1024, 1280, 1440, 1920]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const logs = [];
    page.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/google\.com/.test(m.text())) logs.push(m.text()); });
    page.on("pageerror", (e) => logs.push(e.message));
    page.on("requestfailed", (r) => { if (r.url().startsWith(URL)) logs.push(`falhou: ${r.url()}`); });
    page.on("response", (r) => { if (r.url().startsWith(URL) && r.status() >= 400) logs.push(`${r.status()}: ${r.url()}`); });
    await page.goto(URL, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo({ top: y, behavior: "instant" }); await new Promise((r) => setTimeout(r, 30)); }
      document.querySelectorAll("details").forEach((d) => { d.open = true; });
      document.querySelectorAll("img").forEach((i) => { i.loading = "eager"; });
    });
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(overflow <= 0, `${width}px: rolagem horizontal de ${overflow}px`);
    const wide = await page.evaluate(() => [...document.querySelectorAll("body *")]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.right > window.innerWidth + 1 && !el.closest(".hero-media, .contact-panel, .score-card, .nav, .sprite"); })
      .slice(0, 3).map((el) => el.className || el.tagName));
    ok(!wide.length, `${width}px: elementos passando da tela: ${wide.join(", ")}`);
    const broken = await page.evaluate(() => [...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.currentSrc || i.src));
    ok(!broken.length, `${width}px: imagens não carregadas: ${broken.join(", ")}`);
    const ctaHeights = await page.evaluate(() => [...document.querySelectorAll(".btn, .nav-list a, .burger")]
      .filter((el) => el.offsetParent).map((el) => el.getBoundingClientRect().height).filter((h) => h < 40));
    ok(!ctaHeights.length, `${width}px: ${ctaHeights.length} alvos de toque menores que 40px`);
    ok(!logs.length, `${width}px: console/rede: ${logs.join(" | ")}`);
    await page.close();
  }

  // 2. Conteúdo, links e SEO
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(URL, { waitUntil: "networkidle" });
  const data = await page.evaluate(() => ({
    wa: [...document.querySelectorAll('a[href*="wa.me"]')].map((a) => a.href),
    ig: [...document.querySelectorAll('a[href*="instagram.com"]')].map((a) => a.href),
    ext: [...document.querySelectorAll('a[target="_blank"]')].filter((a) => !/noopener/.test(a.rel)).length,
    anchors: [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")).filter((h) => h.length > 1 && !document.querySelector(h)),
    noAlt: [...document.images].filter((i) => !i.hasAttribute("alt")).length,
    h1: document.querySelectorAll("h1").length,
    title: document.title,
    desc: document.querySelector('meta[name="description"]')?.content.length,
    ld: JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)["@type"],
    status: document.querySelector("[data-status]")?.dataset.state,
    tel: document.querySelector('a[href^="tel:"]')?.getAttribute("href"),
  }));
  ok(data.wa.length >= 6, `poucos links de WhatsApp (${data.wa.length})`);
  for (const href of data.wa) {
    const u = new globalThis.URL(href);
    ok(u.pathname === "/554136281791" && u.searchParams.get("text")?.startsWith("Olá, Posto Campos!"), `link de WhatsApp inválido: ${href}`);
  }
  ok(data.ig.length && data.ig.every((h) => h === "https://www.instagram.com/postocamposoficial/"), "link do Instagram incorreto");
  ok(data.ext === 0, `${data.ext} link(s) externos sem rel=noopener`);
  ok(!data.anchors.length, `âncoras sem destino: ${data.anchors.join(", ")}`);
  ok(data.noAlt === 0, `${data.noAlt} imagem(ns) sem alt`);
  ok(data.h1 === 1, `esperado 1 <h1>, há ${data.h1}`);
  ok(/Campo do Tenente/.test(data.title), "título sem SEO local");
  ok(data.desc >= 120 && data.desc <= 170, `meta description com ${data.desc} caracteres`);
  ok(data.ld === "GasStation", "JSON-LD ausente ou de tipo errado");
  ok(["open", "closed"].includes(data.status), "status de funcionamento não calculado");
  ok(data.tel === "tel:+554136281791", "link de telefone incorreto");

  // 3. Menu mobile: clique, foco e Esc
  const burger = page.locator("[data-burger]");
  await burger.click();
  ok(await page.locator("[data-menu]").evaluate((m) => m.classList.contains("is-open")), "menu não abriu");
  ok(await page.evaluate(() => document.activeElement?.closest("[data-menu]") !== null), "foco não foi para o menu");
  await page.keyboard.press("Escape");
  ok(!(await page.locator("[data-menu]").evaluate((m) => m.classList.contains("is-open"))), "Esc não fechou o menu");
  ok(await page.evaluate(() => document.activeElement?.matches("[data-burger]")), "foco não voltou ao botão do menu");
  await burger.click();
  await page.locator('.nav-list a[href="#servicos"]').click();
  await page.waitForTimeout(900);
  ok(!(await page.locator("[data-menu]").evaluate((m) => m.classList.contains("is-open"))), "menu não fechou após escolher item");
  ok(await page.evaluate(() => Math.abs(document.getElementById("servicos").getBoundingClientRect().top) < 120), "âncora #servicos não rolou até a seção");

  // 4. Teclado: primeiro Tab mostra o link "pular para o conteúdo"
  await page.goto(URL);
  await page.keyboard.press("Tab");
  ok(await page.evaluate(() => document.activeElement?.classList.contains("skip")), "primeiro Tab não foca o link de pular");
  await page.close();

  // 5. Status de funcionamento em datas simuladas (horário de Brasília)
  const cases = [
    ["2026-12-21T10:00:00-03:00", "open", "Aberto agora · fecha às 21h", "1,2,3,4,5,6"],
    ["2026-12-21T20:30:00-03:00", "soon", "Aberto · fecha em 30 min", "1,2,3,4,5,6"],
    ["2026-12-21T22:00:00-03:00", "closed", "Fechado agora · abre amanhã às 06h", "1,2,3,4,5,6"],
    ["2026-12-22T05:10:00-03:00", "closed", "Fechado agora · abre hoje às 06h", "1,2,3,4,5,6"],
    ["2026-12-25T15:00:00-03:00", "open", "Feriado · Aberto agora · fecha às 20h", "0"],
    ["2027-03-26T20:30:00-03:00", "closed", "Fechado agora · abre amanhã às 06h", "0"],
    ["2026-12-20T19:45:00-03:00", "soon", "Aberto · fecha em 15 min", "0"],
  ];
  for (const [when, state, text, row] of cases) {
    const ctx = await browser.newContext();
    await ctx.addInitScript((w) => { window.__POSTO_NOW__ = w; }, when);
    const sp = await ctx.newPage();
    await sp.goto(URL);
    const got = await sp.evaluate(() => ({
      state: document.querySelector("[data-status]").dataset.state,
      text: document.querySelector("[data-status-text]").textContent,
      row: document.querySelector(".hours .is-today")?.dataset.days,
    }));
    ok(got.state === state && got.text === text && got.row === row, `status em ${when}: ${JSON.stringify(got)}`);
    await ctx.close();
  }

  // 6. Menu: foco preso dentro do menu aberto
  const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pm = await ctxM.newPage();
  await pm.goto(URL);
  await pm.click("[data-burger]");
  let escaped = false;
  for (let i = 0; i < 12; i++) {
    await pm.keyboard.press(i % 5 === 4 ? "Shift+Tab" : "Tab");
    if (!(await pm.evaluate(() => !!document.activeElement?.closest("[data-menu], [data-burger]")))) escaped = true;
  }
  ok(!escaped, "o foco saiu do menu aberto");
  await ctxM.close();

  // 7. Copiar endereço
  const ctxC = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const pc = await ctxC.newPage();
  await pc.goto(URL);
  await pc.click("[data-copy]");
  const copied = await pc.evaluate(() => navigator.clipboard.readText());
  ok(/Rua Luiz Stegues Pereira, 425/.test(copied), `endereço não copiado (${copied})`);
  ok((await pc.textContent("[data-copy-label]")) === "Endereço copiado", "botão de copiar sem confirmação");
  await ctxC.close();

  // 8. Eventos de clique para o Analytics
  const pe = await browser.newPage();
  await pe.goto(URL);
  const events = await pe.evaluate(() => {
    document.addEventListener("click", (e) => e.preventDefault());
    document.querySelector('[data-track="wa-hero"]').click();
    document.querySelector('[data-track="tel"]').click();
    return (window.vaq || []).map((a) => `${a[1].name}:${a[1].data.local}`);
  });
  ok(events.join() === "WhatsApp:wa-hero,Telefone:tel", `eventos de clique: ${events.join()}`);
  await pe.close();

  // 9. Página 404
  const p404 = await browser.newPage();
  const res = await p404.goto(`${URL}nao-existe`);
  ok(res.status() === 404 && (await p404.title()).includes("não encontrada"), "página 404 incorreta");
  await p404.close();
} finally {
  await browser.close();
  server.kill();
}

if (failures.length) {
  console.error(`✗ ${failures.length} problema(s):\n  - ${failures.join("\n  - ")}`);
  process.exit(1);
}
console.log("✓ Todos os testes passaram (9 larguras, links, SEO, menu, teclado, horários/feriados, copiar endereço, 404).");
