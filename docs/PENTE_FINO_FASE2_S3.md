# Pente-fino, fase 2 — S3: Content-Security-Policy (só relatório)

Branch `fix/s3-csp-report-only`, a partir do `main` `8a3bf84`. **Não publicado.** Quando publicado, o cabeçalho vale
para todas as páginas do `ordenaapp.com.br`, mas **só relata**: nada é bloqueado.

## Situação antes (auditoria de 22/12/2026)

Produção já envia `HSTS`, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` e `Permissions-Policy`, mas nenhuma
CSP. A CSP não corrige uma falha existente: ela limita o estrago de uma futura injeção de script (por exemplo, roubo
da sessão do lojista), dizendo ao navegador de onde o app pode carregar código, dados e imagens.

## O que mudou

Só o `vercel.json`: um cabeçalho novo, `Content-Security-Policy-Report-Only`, em todas as rotas (inclusive a prévia
de link das lojas, servida por `api/loja.ts`).

| Diretiva | Valor | Por quê |
|---|---|---|
| `default-src` | `'self'` | o resto só do próprio site |
| `script-src` | `'self'` | só os arquivos do build; sem script em linha e **sem `eval`** (o bundle não usa) |
| `style-src` | `'self' 'unsafe-inline'` | estilos em linha da comanda impressa (iframe herda a política), dos avisos (Sonner) e das animações |
| `img-src` | `'self' data: blob: https://rwxxbsijionspnocilat.supabase.co` | logo, capa e fotos do Storage; QR em `data:`; prévias e downloads em `blob:` |
| `font-src` | `'self'` | fontes servidas pelo próprio site |
| `connect-src` | `'self' https://rwxxbsijionspnocilat.supabase.co wss://rwxxbsijionspnocilat.supabase.co` | API, Auth, Storage, Edge Functions e Realtime do Supabase |
| `media-src` | `'self' data: blob:` | reserva para sons (hoje o alerta usa Web Audio, que não passa pela CSP) |
| `worker-src`, `manifest-src`, `frame-src` | `'self'` | nenhum worker ou iframe externo; o iframe de impressão é do próprio site |
| `object-src` | `'none'` | sem plugins |
| `base-uri`, `form-action` | `'self'` | impede trocar a base dos links ou enviar formulários para fora |

Fora de propósito nesta etapa:
- **`frame-ancestors`**: o navegador ignora essa diretiva em modo só relatório. O `X-Frame-Options: DENY`, que já
  existe, continua protegendo contra o site ser aberto dentro de outro. Entra quando a CSP passar a bloquear.
- **`report-uri`/`report-to`**: não há endpoint para receber relatórios. Sem ele, as violações aparecem só no
  console do navegador de quem usa (ver "Próximos passos").
- **PostHog**: está desligado e não carrega. Se for ligado, os hosts dele precisam entrar em `script-src` e
  `connect-src` antes de a CSP bloquear.
- **Pré-visualizações da Vercel**: a barra de comentários da Vercel (`vercel.live`) só aparece em deploys de
  pré-visualização e vai gerar relatórios lá. Isso não acontece em produção.

## Testes (todos locais; nenhuma chamada ao projeto real)

- `scripts/csp/serve.mjs`: serve o build com os **mesmos cabeçalhos do `vercel.json`**, como a Vercel.
- `scripts/csp/preload.mjs`: instrumenta o Playwright sem alterar os testes. Confere que cada página chegou com o
  cabeçalho e coleta cada violação: o evento `securitypolicyviolation` e as mensagens de CSP do console, inclusive
  as do iframe de impressão.
- `scripts/csp/flows.mjs`: o que os testes de tela não exercitam.
  - **Autoteste:** imagem externa, script em linha, atributo em linha, `eval` e fetch externo de propósito; as 5
    violações são acusadas e nenhuma é bloqueada.
  - **Cabeçalho:** presente, e nenhuma `Content-Security-Policy` que bloqueie.
  - **Pedidos:** Realtime (`wss`) e impressão da comanda.
  - **Imagens e downloads:** Storage, `data:`, `blob:` e download de CSV.
- `npm run test:csp` (`scripts/csp/run-all.mjs`): roda todos os `scripts/ui-mock/*.mjs` e o `flows.mjs` com a
  política aplicada e falha com qualquer violação.

```bash
npm run build && node scripts/csp/serve.mjs dist 4173 &
PW_ROOT=<node_modules com playwright>/ npm run test:csp -- <pasta-das-capturas>
```

## Próximos passos (dependem de autorização)

1. Publicar (merge no `main`, deploy automático da Vercel). Em produção, abrir o painel, a vitrine e o MASTER com
   o console aberto e conferir que não há avisos "[Report Only]".
2. Opcional: um endpoint para receber os relatórios (por exemplo `/api/csp-report`, com limite de tamanho e sem dados
   pessoais), para observar os navegadores reais por alguns dias.
3. Passar para `Content-Security-Policy` (bloqueio), acrescentando `frame-ancestors 'none'` e
   `upgrade-insecure-requests`, e repetir os testes. **Não feito nesta etapa.**

**Reverter:** remover o item `Content-Security-Policy-Report-Only` do `vercel.json`. Como ele só relata, nada no
app depende dele.
