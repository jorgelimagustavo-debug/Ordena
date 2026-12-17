#!/usr/bin/env node
// Gera ícones (PNG/ICO) e a imagem de compartilhamento (og-image.jpg) com o
// Chromium do Playwright. Rodar só quando o logo ou a foto principal mudarem.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUB = join(ROOT, "public");
const svg = readFileSync(join(PUB, "favicon.svg"), "utf8");
const b64 = (p) => readFileSync(join(ROOT, p)).toString("base64");
const font = b64("assets/fonts/archivo-latin.woff2");
const serif = b64("assets/fonts/instrument-serif-italic-latin.woff2");
const photo = b64("assets/img/fachada-cobertura-1170.webp");

const browser = await chromium.launch();
const page = await browser.newPage();

async function icon(size, file, pad = 0, bg = "transparent") {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:${bg}}div{width:${size}px;height:${size}px;display:grid;place-items:center}svg{width:${size - pad * 2}px;height:${size - pad * 2}px}</style><div>${svg}</div>`);
  const buf = await page.screenshot({ omitBackground: bg === "transparent", type: "png" });
  writeFileSync(join(PUB, file), buf);
  return buf;
}
const png32 = await icon(32, "favicon-32.png");
await icon(180, "apple-touch-icon.png", 14, "#121314");
await icon(192, "icon-192.png", 10, "#121314");
await icon(512, "icon-512.png", 28, "#121314");

// favicon.ico com um único PNG de 32 px embutido (formato ICO moderno).
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
header.writeUInt8(32, 6); header.writeUInt8(32, 7); header.writeUInt8(0, 8); header.writeUInt8(0, 9);
header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
header.writeUInt32LE(png32.length, 14); header.writeUInt32LE(22, 18);
writeFileSync(join(PUB, "favicon.ico"), Buffer.concat([header, png32]));

// Imagem de compartilhamento 1200×630.
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<!doctype html><style>
@font-face{font-family:A;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:400 800}
@font-face{font-family:S;src:url(data:font/woff2;base64,${serif}) format("woff2");font-style:italic}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;background:#121314;color:#fff;font-family:A;display:grid;grid-template-columns:1fr 520px;overflow:hidden}
.c{padding:64px 0 56px 72px;display:flex;flex-direction:column;justify-content:space-between}
.b{display:flex;align-items:center;gap:14px;font-size:22px;letter-spacing:.14em;text-transform:uppercase}.b svg{width:52px;height:52px}
h1{font-size:96px;font-weight:800;letter-spacing:-.035em;line-height:.92;text-transform:uppercase}
p.t{font-size:38px;font-weight:500;letter-spacing:-.015em;margin-top:20px;line-height:1.15}em{font-family:S;font-weight:400;color:#ff6b70}
.m{font-size:22px;color:#b9b9b5;display:flex;gap:14px;align-items:center}.m i{width:28px;height:2px;background:#d71920}
.p{background:url(data:image/webp;base64,${photo}) 30% 50%/cover;position:relative}.p:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#121314 0%,rgba(18,19,20,0) 35%)}
</style><div class="c"><div class="b">${svg}<span>Posto <b>Campos</b></span></div><div><h1>Posto<br>Campos</h1><p class="t">Abasteça com <em>confiança</em>.</p></div><p class="m"><i></i>Centro · Campo do Tenente – PR</p></div><div class="p"></div>`);
await page.waitForTimeout(200);
writeFileSync(join(PUB, "og-image.jpg"), await page.screenshot({ type: "jpeg", quality: 86 }));
await browser.close();
console.log("Ícones e og-image.jpg gerados em public/");
