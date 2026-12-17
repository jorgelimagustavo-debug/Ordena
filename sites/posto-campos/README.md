# Posto Campos — site institucional (redesign)

Site de página única do **Posto Campos** (Campo do Tenente – PR), refeito a partir do
site anterior (um único HTML de 5,9 MB com fotos e vídeos embutidos em base64).

- **Tecnologia:** HTML semântico, CSS e JavaScript puros. Nenhuma biblioteca em produção.
- **Build:** script Node sem dependências (`scripts/build.mjs`).
- **Peso da página inicial:** ~38 KB de HTML + 27 KB de CSS + 6 KB de JS; imagens em
  AVIF/WebP responsivas, carregadas sob demanda.
- **Lighthouse (build de produção, celular):** desempenho 98 · acessibilidade 100 ·
  boas práticas 100 · SEO 100.

## Estrutura

```
sites/posto-campos/
├── src/                  HTML, CSS e JS-fonte (index.html, 404.html)
├── assets/               fontes auto-hospedadas, imagens otimizadas, vídeos
│   └── img/manifest.json larguras disponíveis de cada foto (gerado)
├── public/               ícones, favicon, og-image.jpg, manifest (vão para a raiz)
├── scripts/
│   ├── build.mjs         gera dist/ (picture responsivo, links de WhatsApp, SEO)
│   ├── serve.mjs         servidor local para testar o build
│   ├── check.mjs         testes automáticos (Playwright)
│   ├── optimize-media.py extrai e otimiza as fotos/vídeos do site original
│   └── brand-assets.mjs  gera favicon/ícones/og-image a partir do logo e da foto
├── _original/            CÓPIA DE SEGURANÇA do site anterior (não é publicada)
├── DESIGN.md             cores, tipografia, componentes e regras de movimento
└── vercel.json           configuração da Vercel (headers de segurança e cache)
```

## Rodar localmente

Requer Node 18+.

```bash
cd sites/posto-campos
npm run dev        # build + servidor em http://localhost:4173
npm test           # build + testes (9 larguras, links, SEO, menu, teclado, horários/feriados, 404)
```

Para regerar mídias (só se trocar fotos): `npm run media` (Python 3 + Pillow + ffmpeg)
e `npm run brand-assets` (usa o Chromium do Playwright).

### Componentes reutilizáveis no HTML-fonte

- `<img data-pic="nome-da-foto" alt="…" sizes="…">` vira um `<picture>` AVIF/WebP/JPG
  com `srcset`, `width`/`height` e `loading="lazy"` no build.
- `href="{{wa:Mensagem}}"` vira `https://wa.me/554136281791?text=Mensagem` (codificado).
- Horários: tabela no HTML + objeto `HOURS` em `src/assets/js/main.js` (status
  "Aberto agora / Fecha em X min / Fechado" em horário de Brasília). Feriados
  nacionais (incluindo Sexta-feira Santa) usam o horário de domingo; feriados
  municipais de Campo do Tenente podem ser acrescentados em `EXTRA_HOLIDAYS` ("MM-DD").
- Botão "Copiar endereço" no cartão de localização.
- **Vercel Web Analytics:** ligado no projeto `posto-campos-demo`. O build inclui o
  script só quando roda na Vercel (`ANALYTICS=false` desliga). Links com
  `data-track` geram eventos (WhatsApp, Telefone, Instagram, Rota, Avaliações Google)
  com o local do clique; eventos personalizados aparecem no painel em planos que os
  suportam (Pro ou superior). Visitas e páginas aparecem em qualquer plano.

## Publicar a demonstração na Vercel

1. Na Vercel, **Add New → Project** e importe este repositório.
2. Em **Root Directory**, escolha `sites/posto-campos`.
3. Framework preset: **Other**. Build e saída já vêm do `vercel.json`
   (`node scripts/build.mjs` → `dist`).
4. Deploy. A URL `*.vercel.app` funciona como demonstração para o cliente.

A demonstração sai com **indexação desligada** (`noindex` + `robots.txt` bloqueando),
para o Google não indexar a URL provisória.

### Quando o cliente aprovar e houver domínio definitivo

Em **Settings → Environment Variables** (Production):

| Variável | Valor |
|---|---|
| `SITE_URL` | `https://www.dominio-do-posto.com.br` (canonical, Open Graph, sitemap, JSON-LD) |
| `SITE_INDEX` | `true` (libera a indexação e publica o sitemap no robots.txt) |

Depois conecte o domínio em **Settings → Domains**. O domínio atual do
estabelecimento **não foi alterado**.

Após publicar no domínio definitivo: cadastrar o site no Google Search Console,
enviar `sitemap.xml` e colocar o link do site no Perfil da Empresa no Google.

## Informações que precisam de confirmação do cliente

Tudo abaixo veio do site anterior e **não pôde ser confirmado por fonte pública**
durante o desenvolvimento:

- [ ] Endereço: Rua Luiz Stegues Pereira, 425 – Centro, CEP 83870-000.
- [ ] WhatsApp / telefone: (41) 3628-1791.
- [ ] Horários: seg. a sáb. 06h–21h; domingos e feriados 06h–20h (e quais feriados municipais o posto segue).
- [ ] Nota **4,5** e **183 avaliações** no Google (atualizar na seção "Reputação").
- [ ] Serviços: gasolina, etanol, diesel (leves e pesados), troca de óleo,
      balanceamento, limpeza de vidros, entrega de combustível, lanchonete/restaurante.
- [ ] Programa **Cliente Fidelidade** com desconto (ainda existe? como participar?).
- [ ] Autorização de uso das fotos e vídeos (vieram do site anterior/Instagram).
- [ ] Bandeira/distribuidora, formas de pagamento, conveniência 24h, ducha, calibragem,
      GNV etc. **não foram incluídos** por falta de confirmação; podem ser acrescentados.
- [ ] Domínio definitivo e acesso ao Perfil da Empresa no Google.
