#!/usr/bin/env node
/**
 * Build de produção do site Posto Campos (sem dependências).
 *
 *  src/      -> HTML, CSS e JS-fonte
 *  assets/   -> fontes, imagens otimizadas e vídeos
 *  public/   -> arquivos servidos na raiz (ícones, OG, manifest)
 *  dist/     -> saída publicada pela Vercel
 *
 * O build:
 *  - expande <img data-pic="nome"> em <picture> AVIF/WebP/JPG responsivo;
 *  - expande {{wa:mensagem}} em links do WhatsApp com texto pré-preenchido;
 *  - injeta a URL do site (canonical, Open Graph, JSON-LD, sitemap);
 *  - minifica CSS/JS de forma conservadora e adiciona versão (?v=hash) para cache;
 *  - valida que todo arquivo local referenciado existe.
 *
 * Variáveis de ambiente:
 *  SITE_URL    URL pública definitiva (ex.: https://www.postocampos.com.br).
 *              Sem ela, usa a URL de produção da Vercel ou localhost.
 *  SITE_INDEX  "true" para liberar a indexação (use só no domínio definitivo).
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const DIST = join(ROOT, "dist");

const WHATSAPP = "554136281791";
const SITE_URL = (
  process.env.SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`) ||
  "http://localhost:4173"
).replace(/\/+$/, "");
const INDEX = process.env.SITE_INDEX === "true";
// Vercel Web Analytics: o script /_vercel/insights/script.js só existe em
// deploys da Vercel com Analytics ligado. Desligue com ANALYTICS=false.
const ANALYTICS = process.env.ANALYTICS ? process.env.ANALYTICS === "true" : Boolean(process.env.VERCEL);

const manifest = JSON.parse(readFileSync(join(ROOT, "assets/img/manifest.json"), "utf8"));
const hash = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 10);
const escapeAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/* ---------- 1. Limpa e copia ---------- */
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
cpSync(join(ROOT, "public"), DIST, { recursive: true });
for (const dir of ["fonts", "img", "video"]) {
  cpSync(join(ROOT, "assets", dir), join(DIST, "assets", dir), {
    recursive: true,
    filter: (p) => !p.endsWith("manifest.json"),
  });
}

/* ---------- 2. CSS e JS ---------- */
function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,>])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}
function minifyJs(js) {
  // Conservador: remove só comentários de bloco e linhas em branco/indentação.
  return js
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//"))
    .join("\n");
}
const versions = {};
for (const [rel, min] of [["assets/css/styles.css", minifyCss], ["assets/js/main.js", minifyJs]]) {
  const out = min(readFileSync(join(SRC, rel), "utf8"));
  mkdirSync(dirname(join(DIST, rel)), { recursive: true });
  writeFileSync(join(DIST, rel), out);
  versions[`/${rel}`] = hash(out);
}

/* ---------- 3. HTML ---------- */
function picture(attrs) {
  const get = (name) => attrs.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  const name = get("data-pic");
  const info = manifest[name];
  if (!info) throw new Error(`Imagem "${name}" não existe em assets/img/manifest.json`);
  const sizes = get("sizes") || "100vw";
  const srcset = (ext) => info.widths.map((w) => `/assets/img/${name}-${w}.${ext} ${w}w`).join(", ");
  const loading = get("loading") || "lazy";
  const extra = attrs
    .replace(/\s(data-pic|sizes|loading|alt)="[^"]*"/g, "")
    .trim();
  const ratioH = Math.round((info.h * info.fallback) / info.w);
  return (
    `<picture>` +
    `<source type="image/avif" srcset="${srcset("avif")}" sizes="${sizes}">` +
    `<source type="image/webp" srcset="${srcset("webp")}" sizes="${sizes}">` +
    `<img src="/assets/img/${name}-${info.fallback}.jpg" alt="${get("alt") ?? ""}" width="${info.fallback}" height="${ratioH}" loading="${loading}" decoding="${loading === "eager" ? "sync" : "async"}"${extra ? " " + extra : ""}>` +
    `</picture>`
  );
}

function renderHtml(html) {
  return html
    .replace(/<img\s([^>]*data-pic="[^"]+"[^>]*)>/g, (_, attrs) => picture(" " + attrs))
    .replace(/\{\{wa:([^}]+)\}\}/g, (_, msg) => escapeAttr(`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(msg.trim())}`))
    .replace(/%%SITE_URL%%/g, SITE_URL)
    .replace(/\n?%%ANALYTICS%%/g, ANALYTICS ? '\n<script src="/_vercel/insights/script.js" defer></script>' : "")
    .replace(/%%ROBOTS%%/g, INDEX ? "index, follow, max-image-preview:large" : "noindex, nofollow")
    .replace(/(href|src)="(\/assets\/(?:css|js)\/[^"?]+)"/g, (m, attr, path) =>
      versions[path] ? `${attr}="${path}?v=${versions[path]}"` : m)
    .replace(/\n\s*<!--(?!\[)[\s\S]*?-->/g, "");
}

for (const file of readdirSync(SRC).filter((f) => f.endsWith(".html"))) {
  writeFileSync(join(DIST, file), renderHtml(readFileSync(join(SRC, file), "utf8")));
}

/* ---------- 4. robots.txt e sitemap.xml ---------- */
writeFileSync(
  join(DIST, "robots.txt"),
  INDEX
    ? `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`
    : `# Versão de demonstração: indexação desligada (defina SITE_INDEX=true no domínio definitivo).\nUser-agent: *\nDisallow: /\n`,
);
writeFileSync(
  join(DIST, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${SITE_URL}/</loc><changefreq>monthly</changefreq><priority>1.0</priority></url>\n</urlset>\n`,
);

/* ---------- 5. Validação de referências locais ---------- */
const problems = [];
for (const file of readdirSync(DIST).filter((f) => f.endsWith(".html"))) {
  const html = readFileSync(join(DIST, file), "utf8");
  const refs = [...html.matchAll(/(?:href|src|poster)="(\/[^"#?]*)/g), ...html.matchAll(/srcset="([^"]+)"/g)]
    .flatMap((m) => (m[0].startsWith("srcset") ? m[1].split(",").map((s) => s.trim().split(" ")[0]) : [m[1]]));
  for (const ref of new Set(refs)) {
    if (ref === "/" || ref.startsWith("/_vercel/")) continue;
    if (!existsSync(join(DIST, ref))) problems.push(`${file}: ${ref}`);
  }
  if (/\{\{|%%/.test(html)) problems.push(`${file}: marcador não substituído`);
}
const cssRefs = [...readFileSync(join(DIST, "assets/css/styles.css"), "utf8").matchAll(/url\("?(\/[^")]+)"?\)/g)];
for (const [, ref] of cssRefs) if (!existsSync(join(DIST, ref))) problems.push(`styles.css: ${ref}`);
if (problems.length) {
  console.error("Referências quebradas:\n  " + problems.join("\n  "));
  process.exit(1);
}

/* ---------- Resumo ---------- */
function size(dir) {
  return readdirSync(dir).reduce((t, f) => {
    const p = join(dir, f);
    return t + (statSync(p).isDirectory() ? size(p) : statSync(p).size);
  }, 0);
}
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`Build OK → ${relative(process.cwd(), DIST) || "dist"}`);
console.log(`  URL do site: ${SITE_URL}  |  indexação: ${INDEX ? "liberada" : "desligada (demo)"}  |  analytics: ${ANALYTICS ? "ligado" : "desligado"}`);
console.log(`  index.html ${kb(statSync(join(DIST, "index.html")).size)} · CSS ${kb(statSync(join(DIST, "assets/css/styles.css")).size)} · JS ${kb(statSync(join(DIST, "assets/js/main.js")).size)} · total ${kb(size(DIST))}`);
