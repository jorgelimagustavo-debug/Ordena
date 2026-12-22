# Progresso

Última atualização: 2026-12-22.

Homologação: Supabase **`rwxxbsijionspnocilat`** (ORDENA, sa-east-1, free) — separado do protótipo "Projeto 02".
Vercel: projeto **`ordena`** (`prj_Q8FQrNF3zo7Iyl5e2rKGnOfrxwK5`, time MJ SITES), conectado a `jorgelimagustavo-debug/Ordena` (deploy automático a cada push em `main`). Produção: https://ordenaapp.com.br (domínio próprio; `www` redireciona com 308 para o domínio sem www; https://ordena-eosin.vercel.app continua respondendo). Prévias protegidas por login Vercel.
GitHub: repositório definido como **`contatomorvik/ordena`**, ainda sem acesso a partir deste ambiente (ver Pendências).

## Webhook do Mercado Pago: estorno/chargeback (R2) e fila recuperável (R3) — 22/12/2026 (merge `af227bf`, **publicado em 22/12/2026**)

**Publicação em produção (22/12/2026, autorizada):**
- Código: `main` no commit `af227bf` (merge de `fix/mp-webhook-r2-r3` em `b3aff8b`); deploy Vercel do merge
  `dpl_CeYKkkAXHRczoojjWX5M9sJyDRtg` READY.
- Migration `ordena_0053_mp_webhook_recovery` aplicada sozinha às 19:11:44 UTC, registrada como versão
  **`20261222191144`** (conteúdo idêntico ao arquivo de `af227bf`, sha256 `c5705f46…`). 0048, 0049 e 0050 **não**
  aplicadas; 49 → 50 migrations.
- Conferência da migration: RLS ligado na fila; tabela só leitura para `authenticated` (via política
  `(select private.is_platform_admin())`), nada para `anon`; sequência sem uso por `anon`/`authenticated`;
  `service_mp_*` e `service_apply_checkout` só `service_role`; `admin_*` sem `anon`; hashes das funções novas iguais
  aos do banco testado. Objetos antigos idênticos à linha de base (funções, tabelas, políticas, cron, triggers e
  planos); +8 funções e +1 política, todas da 0053. Dados inalterados (fila 0, eventos 0, checkouts, assinaturas,
  `subscription_events` 14, `audit_logs` 2367, 3 lojas). Advisors: só +2 WARN (as duas funções `admin_*`, de
  administrador por desenho) e +2 INFO de índice ainda não usado. Cache do PostgREST recarregado sozinho (as RPCs
  novas respondem 401 `42501` pela API; RPC inexistente responde 404 `PGRST202`).
- `mercadopago-webhook` **v22** publicada às 19:15:45 UTC a partir de `af227bf` (v21 → v22, ezbr `3b7611ec…`),
  `verify_jwt=false`, mesmos arquivos (`source/index.ts` e `_shared/http.ts`, `origins.ts`, `mercadopago.ts`). Secrets
  inalterados; outras Edge Functions inalteradas.
- Fumaça: GET 405; POST sem assinatura 401; reprocessamento sem token 401; reprocessamento com token aleatório 401;
  notificação que não é de pagamento 200 "ignored". Painel de saúde zerado (`failed`, `pending`, `processing`,
  `needs_review` e eventos abertos = 0). Logs da v22: inicialização em 32 ms e só o aviso esperado
  "Webhook recusado: sem cabeçalho x-signature"; sem erros de banco além das recusas provocadas no teste do cache.
- Reversão: reimplantar a v21 (código de `8fae200`), compatível com a 0053; a migration não precisa ser desfeita.

**Pendente após a publicação (não autorizado ainda):**
- L2: alinhar o `MP_WEBHOOK_SECRET` com a aplicação dona do `MP_ACCESS_TOKEN` e validar um pagamento sandbox de ponta
  a ponta (estorno e chargeback reais também não foram exercitados).
- Agendador do reprocessamento: nenhum configurado; sem ele, a fila só é retomada pela varredura feita depois de cada
  notificação nova (recomendação: Vercel Cron, se o plano for Pro).
- `MP_REPROCESS_TOKEN`: não criado (sem ele, o reprocessamento aceita só a chave de serviço).
- L1: SMTP próprio (e-mails de Auth e teste real de convite).
- S1: excluir a `mp-diagnostic` (v5) pelo painel do Supabase.

**Desenvolvimento:**
- R2: estorno e chargeback de pagamento aprovado suspendem a assinatura quando ela é a vigente e foi paga por essa
  cobrança. A renovação antecipada preserva o período anterior. Repetição, ordem trocada, estorno de pagamento duplicado
  e pagamento mais novo não revogam nada indevidamente; o que for ambíguo vai para revisão.
- R3: fila durável `payment_webhook_inbox` gravada antes do processamento; estado atual lido na API; evento concluído
  só após sucesso; espera crescente e no máximo 8 tentativas (`failed`); posse com prazo; varredura a cada chamada,
  reprocessamento protegido pela chave de serviço, `admin_requeue_payment_webhook` e `admin_payment_webhook_health`.
- Migration `0053_mp_webhook_recovery` (aditiva) e `mercadopago-webhook` alterada. Testes: `test:db` ALL OK
  (56 asserções novas), `test:billing` 145/145 (55 novas: os 8 cenários obrigatórios e as correções P1–P9 da
  revisão pré-merge), vitest 656/656, typecheck, ESLint e build ok.
- Revisão pré-merge (P1–P9): tempo limite e varredura depois da resposta, erros de configuração e falha do
  `/users/me` viram nova tentativa, recolocar na fila reabre evento com erro, casos em revisão no painel, assinatura
  feita no teste estornada volta a ser teste, token próprio `MP_REPROCESS_TOKEN`, rótulo "retomado" e privilégios da
  sequência. Agendamento recomendado: Vercel Cron (se Pro); nada configurado.
- Plano de publicação e reversão: [MP_WEBHOOK_R2_R3.md](MP_WEBHOOK_R2_R3.md). Ordem: migration primeiro, função depois
  (seguida na publicação acima).

## Pente-fino, fase 2 — publicação de S3, S6 e S5 em 22/12/2026 (S1 pendente)
Escopo e testes: [PENTE_FINO_FASE2_S3.md](PENTE_FINO_FASE2_S3.md) e [PENTE_FINO_FASE2_S6.md](PENTE_FINO_FASE2_S6.md).

**S3 — CSP só relatório (Report-Only):**
- merge `de09523` no `main`; deploy Vercel `dpl_6v47CUdFNMYc4BQYYuq9b9MMiyJ4` (produção, READY);
- cabeçalho `Content-Security-Policy-Report-Only` em todas as rotas, idêntico ao `vercel.json`, sem cabeçalho de bloqueio;
- o bundle do app em produção ficou idêntico ao anterior (`index-bE8NOCDJ.js`): só o cabeçalho mudou;
- `npm run test:csp`: 0 violações em 158 páginas (testes de tela locais com os cabeçalhos de produção);
- o navegador automatizado deste ambiente recebe o desafio padrão anti-robô da Vercel em produção (projeto sem
  regra de firewall própria); não foi contornado nem alterado.

**S6 — limite de convites e rollback da conta:**
- merge `4acebe6` no `main`; deploy Vercel `dpl_41KJ7UQLvpDSqykmt5kg6DfJZgYa` (produção, READY);
- migration `ordena_0052_staff_invite_limits` aplicada com `apply_migration` às 17:05:07 UTC, versão registrada
  `20261222170507` (arquivo `20270101010000_ordena_0052_staff_invite_limits.sql`, sha256 `720cee2f…`);
  0048–0050 não aplicadas;
- antes: dependências conferidas, sem conflito de nomes, hashes de funções/tabelas/políticas e advisors registrados;
- depois: hashes das funções, tabelas e políticas existentes idênticos; `EXECUTE` das duas funções só para
  `service_role` (além do dono); `private.staff_invites` com RLS, sem privilégios para `anon`/`authenticated`/
  `service_role`, 0 linhas; advisors de segurança iguais aos de antes, exceto o INFO esperado "RLS sem política"
  da tabela nova; logs do Postgres sem erros;
- Edge Function `staff-invite` reimplantada a partir do `main` (v16 → **v17**, `verify_jwt` ligado).

**S5 — CORS pelo `_shared/origins.ts`:**
- reimplantadas a partir do `main`, só com a troca do `_shared/http.ts` (código das funções inalterado desde a
  versão publicada): `admin-test-users` v16 → **v17**, `billing-checkout` v17 → **v18**, `menu-import-extract`
  v3 → **v4**, todas com `verify_jwt` ligado;
- o pacote da `billing-checkout` passou a levar o `mercadopago.ts` atual; as funções que ela usa (`mp`,
  `checkoutLink`, `assertSandboxAccount`) são as mesmas;
- `mercadopago-webhook` (v21) não foi tocada.

**Testes de fumaça (sem dados reais, sem convite):** nas 4 funções reimplantadas, `OPTIONS` responde 200 com
`Access-Control-Allow-Origin: https://ordenaapp.com.br` (origem estranha também recebe o domínio do app, e o navegador
recusa), `POST` sem login responde 401; logs: inicialização em 30–35 ms, sem avisos `[cors]` nem erros.

**Pendente:**
- S1: excluir a `mp-diagnostic` (v5, exige JWT e responde 410). Não há referências no código; as ferramentas deste
  ambiente não excluem funções. Fazer no painel do Supabase (Edge Functions → mp-diagnostic → Delete).
- Teste real de convite de equipe: aguarda o SMTP (L1).
- CSP em modo de bloqueio e endpoint de relatórios: não autorizados nesta etapa.

**Reversão:** CSP — remover o cabeçalho do `vercel.json` ou promover o deploy anterior na Vercel. S6 — reimplantar a
`staff-invite` com o código de `8a3bf84` e depois remover as duas funções e a tabela da 0052. S5 — reimplantar as
funções com o `_shared/http.ts` de `8501892^`.

## Pente-fino, fase 1 — 22/12/2026 (branch `fix/pente-fino-fase-1`, **não publicado**)
Correções:
- B1: venda lançada no Financeiro no dia da loja.
- B2: a fila sempre mostra os pedidos mais recentes e avisa sobre pedidos antigos em aberto.
- B3/B4: estoque somado por produto e travado na confirmação, com teste de concorrência real via dblink.
- S4: sem escalada de permissões em papéis personalizados.
- CORS mais restrito sem `APP_ORIGINS`.
- Mensagem própria para senha vazada (proteção ainda desligada).
- Convenção de numeração de migrations: [MIGRATIONS.md](MIGRATIONS.md).

Detalhes, testes e riscos em [PENTE_FINO_FASE1.md](PENTE_FINO_FASE1.md).

**Publicação (22/12/2026):**
- `main` `e30de75` no ar pelo Vercel.
- Migration `ordena_0051_pente_fino_fase1` aplicada em produção às 14:58:59 UTC (11:58 em Brasília), versão registrada
  `20261222145859`, seguindo [PUBLICACAO_0051.md](PUBLICACAO_0051.md).

Antes de aplicar:
- última migration era a 0047;
- 7 assinaturas iguais à coluna "Antes";
- md5 do arquivo `ae51224d…`;
- 0 pedidos nas 3 horas anteriores;
- cópia das definições tirada de produção.

Depois de aplicar:
- 6 assinaturas iguais à coluna "Depois";
- ACL, donos, gatilhos e RLS inalterados;
- alertas de segurança idênticos aos de antes;
- logs sem erros.

Testes que criam dados em produção não foram executados (dependem de autorização). Edge Functions não foram
reimplantadas.

## Verificado (com evidência)
| Área | Teste | Resultado |
|---|---|---|
| Banco (local) | `npm run test:db` — RLS, motor de planos, pedidos, cobrança, simulador, normalização de telefone | 119/119 |
| Fluxo principal (Supabase real) | `npm run test:e2e` — login, onboarding em trial, cardápio via RLS, vitrine anônima, cotação no servidor, pedido gravado antes do WhatsApp, acompanhamento público, painel, permissões da cozinha, isolamento entre estabelecimentos, bloqueio de recurso (P0403) e de limite (80 produtos), MASTER, simulador (trial → vencimento → checkout → pagamento simulado → PRO ativo), simulador recusa estabelecimento real | 52/52 |
| Operação (Supabase real) | `npm run test:e2e:ops` — autenticação (senha errada, renovação, saída local e global), entregador vinculado, **Realtime** (proprietário recebe; entregador sem `orders.view` não recebe), entrega sem GPS com regras de transição, histórico de status, financeiro (receita automática idempotente, despesa só com autor, resumo, relatório básico), **Storage** (envio, URL pública, bloqueios por papel/loja/tipo, remoção), matriz de papéis gerente/atendente/cozinha/entregador | 54/54 |
| Navegador (Chromium, build de produção, Supabase real) | vitrine → sacola → pedido → `wa.me/55…` aberto só depois do `place_order`; pedido no painel; 4 telas MASTER; 0 erros JS | 9/9 |
| Edge Functions publicadas | 401 sem login, 403 para não-admin/estabelecimento real, contas de teste por papel funcionando, webhook 503 enquanto o Mercado Pago não está configurado | ok |
| Histórico de migrations | Arquivos locais renomeados para as versões registradas no projeto (0001–0016). Esquema remoto comparado com um banco limpo criado só pelos arquivos: colunas, índices, gatilhos, permissões, políticas, catálogo, permissões e planos idênticos; funções idênticas exceto comentários | ok |
| Frontend | `tsc -b`, `vite build`, 7 testes unitários | ok |

## Corrigido a partir dos testes reais
- WhatsApp da loja sem DDI gerava `wa.me` para outro país → normalização no banco (0014) e no frontend.
- Remover/substituir imagem no Storage não funcionava (faltava política de SELECT) → migration 0015.
- Teste grátis reduzido de 14 para 3 dias (migration 0016): nova versão v2 publicada para BASIC, PRO e MASTER com preços e direitos idênticos; v1 (14 dias) arquivada. Assinaturas existentes mantêm o contrato. Verificado no banco remoto: loja nova criada por `create_tenant` recebe 3 dias.
- Webhook retornava 500 sem segredos → 503 explícito. Índices de FKs (0013). Chave React no Simulador.

## Domínio próprio — validado em 07/12/2026
- `ordenaapp.com.br` (DNS no HostGator): `A @ 216.198.79.1`, `CNAME www 056a66d64316d646.vercel-dns-017.com.`, sem AAAA. Vercel: ambos `misconfigured: false`.
- SSL: certificado Let's Encrypt para `ordenaapp.com.br` e `www` (emitido via Vercel, renovação automática, vence 07/03/2027).
- HTTPS 200 em `/`, `/app`, manifest e ícones, com HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`. `www` → 308 para o domínio sem www, preservando caminho e query.
- Supabase (painel, feito pelo proprietário): `APP_URL=https://ordenaapp.com.br`, `APP_ORIGINS=https://ordenaapp.com.br,https://www.ordenaapp.com.br,https://ordena-eosin.vercel.app`; Site URL `https://ordenaapp.com.br`; Redirect URLs `https://ordenaapp.com.br/**` e `https://ordena-eosin.vercel.app/**`.
- E2E com contas de QA temporárias (criadas e removidas no mesmo dia com `remove_qa_data.sql`; planos com o mesmo hash antes/depois): backend `test:e2e` 52/52, `test:e2e:ops` 54/54; navegador em https://ordenaapp.com.br 9/9 (vitrine, pedido gravado antes do wa.me, pedido no painel do proprietário, login, telas MASTER, sem erros JS).
- Não coberto por esses testes: links de e-mail do Auth (confirmação/redefinição) — dependem do SMTP próprio. Resta no Storage 1 imagem de QA órfã de 05/12 (68 bytes, `tenant-public/d96c151e-…/qa-….png`), removível pelo painel.

## Autenticação: confirmação, reenvio e recuperação de senha — 08/12/2026
- Retorno do link de confirmação: o cliente usa o fluxo implícito (padrão do supabase-js), então o link funciona mesmo aberto em outro aparelho; com sessão válida cai direto em `/onboarding` (mantém `?plano=`).
- Link expirado/já usado (`#error=...&error_code=otp_expired`): o erro é lido e removido da URL na carga (`src/lib/authFlow.ts`); fora das telas de autenticação leva a `/entrar`, que explica o problema e oferece reenviar a confirmação. Antes a pessoa caía no login sem explicação.
- Tela "Confirme seu e-mail": reenvio (`auth.resend`) com intervalo de 60 s guardado por e-mail (sobrevive a recarregar), respeita o tempo pedido pelo Supabase ("after N seconds"), "Digitei o e-mail errado" e atalho para entrar. Login com e-mail não confirmado também oferece o reenvio.
- Cadastro com e-mail já confirmado (Supabase devolve usuário sem identidades) agora avisa e oferece entrar/recuperar senha.
- Recuperação: nova tela `/recuperar-senha` (resposta neutra, não revela se a conta existe; intervalo de 60 s); `/redefinir-senha` valida o link (expirado → pede outro; sem sessão → orienta), pede a senha duas vezes e confirma a troca.
- Mensagens do Supabase Auth traduzidas (limites de envio, falha de SMTP, senha igual/fraca, sessão expirada, sem conexão).
- `0017`: `redefinir-senha`, `recuperar-senha` e `pedido` reservados como endereço de loja (a rota fixa esconderia a vitrine).
- Dica do endereço da loja no onboarding mostrava `ordena.app`; agora usa o domínio atual.
- Testes: unitários 13/13, banco 120/120, navegador 27/27 contra o Supabase de produção (link expirado de confirmação e de recuperação, contagem e reenvio, conta existente, falha de SMTP, senha errada, e-mail não confirmado, pedido de recuperação, troca de senha real com sessão: senha antiga recusada e nova aceita). Conta de QA temporária criada e removida; planos com o mesmo hash.
- Não coberto: abrir um link real recebido por e-mail (depende do SMTP funcionando).

## Formulários: campo perdia o foco a cada tecla (celular) — 08/12/2026
- Causa: `Modal` (`src/components/ui.tsx`) focava a própria caixa num `useEffect` que dependia de `onClose`; como cada tela passa `onClose={() => setX(null)}` (função nova a cada render), toda tecla digitada devolvia o foco ao diálogo e o teclado do celular fechava. Afetava todos os formulários em modal (29 usos).
- Correção: `onClose` guardado em ref; foco inicial só ao abrir e só se nada dentro do diálogo já estiver focado; fundo fecha só com clique no próprio fundo.
- Envio de imagem (produto e logo/capa): o fim do envio sobrescrevia o formulário com a versão de antes (`setProd({ ...prod, image_path })`), apagando o que foi digitado durante "Enviando…". Agora as atualizações são funcionais e um envio que termina depois de fechar/trocar de produto é ignorado. Limite de 60 s com mensagem clara (nos logs não houve requisição de upload durante o vídeo: ficava "Enviando…" sem fim), campo de arquivo liberado para escolher a mesma foto de novo.
- Adicionais do produto com chaves estáveis (antes o índice): remover uma linha não troca o conteúdo das seguintes.
- Nenhum componente declarado dentro de outro e nenhuma `key` instável (`Math.random`/`Date.now`) no app.
- Teste de navegador (iPhone 13 emulado e desktop, Supabase real, envio de imagem atrasado em 4 s): produção antes da correção falhou 7 de 11 (Nome perdeu o foco 5/5 teclas, Descrição 10/10, texto apagado após o envio); versão corrigida 11/11 nos dois. Conta e loja de QA temporárias removidas; planos com o mesmo hash.

## Auditoria LGPD (08/12/2026) — detalhes em `docs/LGPD.md`
- Migration 0018 `erase_customer` aplicada em produção: exclusão a pedido do titular apaga cadastro e anonimiza pedidos; auditoria sem dados pessoais. `npm run test:db` 128/128.
- Webhook Mercado Pago grava/loga só o mínimo do pagamento (sem nome, e-mail, CPF, IP do pagador); implantado (v12) e testado (200/401/405).
- E-mail não vai mais na URL das telas de autenticação; fonte do logo servida pelo próprio site (sem Google Fonts).
- `/privacidade` e `/termos` com links no rodapé, vitrine, acompanhamento, cadastro e checkout.
- Teste de navegador com loja de QA temporária em produção 11/11 (aviso no checkout, acompanhamento sem dados pessoais, exclusão pelo CRM, pedido anonimizado, sem erros JS); QA removida, planos com o mesmo hash, conta e loja reais intactas.
- Pendente do proprietário: razão social/CNPJ/DPO nos textos, revisão jurídica, retenção de `audit_logs`, proteção contra senhas vazadas, SMTP (Resend), consentimento de marketing no checkout.

## Validação Mercado Pago — sandbox (08/12/2026)
- `npm run test:billing`: código real de `billing-checkout` e `mercadopago-webhook` em Node (shim de Deno) contra o Postgres local com todas as migrations e a API do Mercado Pago simulada — 55/55: leitura de `MP_ENV`/`MP_ACCESS_TOKEN`/`MP_ALLOW_NON_TEST_TOKEN`/`MP_WEBHOOK_SECRET`, preço só do banco, assinatura HMAC (segredo errado, id trocado, replay > 24 h), aprovado, recusado, em análise, valor menor, moeda, live_mode divergente, duplicado, MP fora do ar, ausência de PII em eventos/logs, ativação só pelo webhook.
- Produção (loja de QA `qa-billing`): `billing-checkout` gera link do **sandbox** (R$ 149,90, preferência criada); webhook recusa assinatura forjada (401). Logs sem erro e sem PII.
- **Corrigido (migration 0019, aplicada em produção):** pagamento aprovado e validado pelo webhook depois de recusa no mesmo link, em link com mais de 3 dias ou em pedido substituído agora ativa o plano (idempotente) e cancela outro pedido pendente. Se outra cobrança da loja já foi paga depois do pedido, ou se chega um segundo pagamento para a mesma cobrança, a assinatura não é alterada e o caso fica marcado para revisão/estorno (`payment_needs_review` no histórico). Aprovação manual continua exigindo cobrança pendente. `private.apply_checkout_approved`/`apply_checkout_failed` deixaram de ser executáveis por usuários logados (o schema `private` já não era exposto pela API). Testes: `test:db` 141/141, `test:billing` 77/77; teste em produção na loja de QA com rollback.
- **Corrigido ("Ops, ocorreu um erro" no sandbox):** o token APP_USR- é de um **usuário de teste vendedor** (conta 3914529226, a mesma da preferência), mas o link entregue era o `sandbox_init_point`, que só serve para credenciais TEST-. Agora: token TEST- → `sandbox_init_point`; APP_USR- em sandbox → `init_point`, **somente** se `/users/me` confirmar a tag `test_user` (conta real em sandbox é recusada antes de criar cobrança); o webhook aceita `live_mode=true` em sandbox só nessa mesma condição, e em produção pagamento de teste nunca ativa plano. `billing-checkout` v13, `mercadopago-webhook` v15; `test:billing` 80/80. Função temporária `mp-diagnostic` desativada (excluir no painel).
- **Pagamento de teste real (08/12, operação 192887329233, R$ 149,90):** o Mercado Pago enviou o webhook com `x-signature` e `x-request-id`, dentro da janela de tempo, mas o HMAC não confere com `MP_WEBHOOK_SECRET` → 401, nada processado, plano não ativado, nenhum dado pessoal gravado. Causa: o segredo configurado não é a assinatura secreta da aplicação do vendedor de teste. Pendente (proprietário): copiar a assinatura secreta de Webhooks dessa aplicação para `MP_WEBHOOK_SECRET`; as novas tentativas do Mercado Pago passam a ser aceitas. O webhook (v16) agora registra o motivo da recusa, sem segredo nem PII.
- **Após a troca do `MP_WEBHOOK_SECRET` (08/12, noite):** o Mercado Pago não reenviou o pagamento 192887329233 (última tentativa às 11:05 UTC, antes da troca, recusada). O teste do simulador do Mercado Pago (`subscription_preapproval`, id 123456) respondeu 200, mas notificações que não são de pagamento eram ignoradas **antes** da verificação da assinatura — portanto **o novo segredo ainda não foi confirmado**. Webhook v18: notificações ignoradas que chegam assinadas agora registram "assinatura válida/inválida" (resposta continua 200; `test:billing` 82/82). A loja `qa-billing` foi removida a pedido; ativação ponta a ponta com pagamento real em sandbox fica **pendente**. Para confirmar o segredo: repetir o simulador (qualquer evento) e ver nos logs da função `Notificação ignorada (...): assinatura válida`; para revalidar a ativação, criar uma nova loja de teste e pagar com o comprador de teste.
- **Simulador às 20:47 (23:47 UTC), webhook v18:** chegou assinado, mas **"assinatura inválida — HMAC divergente"**: o `MP_WEBHOOK_SECRET` atual **não confere** com o segredo usado pelo Mercado Pago. Webhook v19: remove espaços/quebras nas pontas do segredo e o log de recusa mostra só o formato do segredo (nunca o valor); `test:billing` 84/84. Diagnóstico em produção: segredo salvo com 64 caracteres, sem espaços nas pontas, **não hexadecimal**. **Pendente (proprietário):** copiar de novo a "Assinatura secreta" em Suas integrações → aplicação → Webhooks (a mesma aplicação onde o simulador é disparado; se tiver sido regenerada, usar a nova) e salvar em `MP_WEBHOOK_SECRET`; repetir o simulador e procurar no log `assinatura válida`.
- **✅ Segredo confirmado (08/12, 20:59 de Brasília / 23:59 UTC):** após salvar a configuração de Webhooks e copiar a assinatura secreta hexadecimal para `MP_WEBHOOK_SECRET`, o simulador do Mercado Pago chegou ao webhook (v20 = código da v19 após a troca do secret) e o log registrou **`assinatura válida`**. Validação de assinatura em produção (sandbox) concluída. **Ainda não validado ponta a ponta:** um pagamento real aprovado no sandbox ativando o plano pelo webhook (a loja `qa-billing` foi removida; para isso, criar nova loja de teste, gerar o link e pagar com o comprador de teste). A lógica de ativação está coberta por `test:billing` (84/84) e `test:db` (178/178).
- **❌ Pagamento real no sandbox recusado pela assinatura (08/12, 21:47 de Brasília / 00:47 UTC de 09/12):** loja de teste `qa-e2e-billing` (plano PRO, R$ 149,90, checkout `37f2bc22…`), operação **#193044522983 aprovada** no Mercado Pago. As notificações chegaram (`type=payment` duas vezes + formato antigo `topic=payment`/`merchant_order`), mas as de `type=payment` voltaram **401 — HMAC divergente** (segredo com 64 caracteres hexadecimais, request-id presente). Como a recusa acontece antes da consulta à API, **nada foi gravado**: 0 linhas em `payment_webhook_events`, checkout ainda `pending`, assinatura ainda `expired`/basic — portanto também nenhum dado pessoal gravado. Diagnóstico: o simulador assina com o segredo da aplicação em que foi disparado, mas o pagamento real é assinado com o segredo da **aplicação dona do `MP_ACCESS_TOKEN`** (vendedor de teste, usuário 3914529226, prefixo da preferência). Provavelmente são aplicações diferentes: o segredo salvo valida o simulador, mas não o pagamento real. **Pendente (proprietário):** abrir o painel do Mercado Pago logado no vendedor de teste, entrar na aplicação cujas credenciais estão em `MP_ACCESS_TOKEN`, configurar Webhooks (URL do `mercadopago-webhook`, evento Pagamentos), copiar a assinatura secreta para `MP_WEBHOOK_SECRET`. O Mercado Pago reenvia notificações recusadas; se o reenvio não chegar, gerar novo pagamento na mesma loja. A loja `qa-e2e-billing` e o usuário de teste **foram mantidos** até a validação; morge intacta (trial até 17/12, 0 checkouts) e hashes dos planos inalterados.
- **⏸️ Validação E2E com pagamento real pausada (09/12/2026, a pedido).** Registro: pagamento sandbox **#193044522983 aprovado** no Mercado Pago (1x R$ 149,90, PRO), **não aplicado** pelo ORDENA (webhook 401 por assinatura). **Pendente:** alinhar `MP_WEBHOOK_SECRET` com a assinatura secreta da aplicação da conta **3914529226** (dona do `MP_ACCESS_TOKEN`) — ação do proprietário no painel do Mercado Pago. Depois, repetir o teste com nova loja de teste. Loja `qa-e2e-billing` e usuário removidos (ver seção de QA); nenhum dado pessoal gravado (0 ocorrências de payer/nome/e-mail/CPF/IP/titular em `billing_checkouts.raw`, `payment_webhook_events`, `subscription_events` e logs das funções desde 09/12 00:00 UTC).
- Pendente: pagamento sandbox real com comprador de teste (o proxy deste ambiente bloqueia o domínio do Mercado Pago) para validar a entrega real do webhook.

## Planos, upgrades e descontos — implementado (09/12/2026)
Detalhes em `docs/PLANOS_UPGRADE.md` (seções 2.3 e 2.4). Decisões: período pago começa no fim do teste; sobra de
crédito vira dias extras.
- Migration 0021 aplicada em produção (versão `20261209014618`). Conferido depois: planos, versões e preços com o
  mesmo hash de antes; `morge` idêntica (assinatura, loja, 1 produto, 3 pedidos, 1 cliente, 0 cobranças).
  Cotação somente leitura: a `morge` pode assinar o PRO por R$ 149,90 antes de 17/12 e o período começa em 17/12.
- Nova tela de assinatura com original → desconto → crédito → total, vigência, ganhos/perdas e trava do valor.
- Testes locais: `test:db` 339 asserções OK, `test:billing` 90/90, vitest 36/36, typecheck e build OK.
- **Não validado:** nenhum pagamento real nem E2E remoto foi feito para isso. A ativação por webhook em produção
  continua dependendo do alinhamento do `MP_WEBHOOK_SECRET` com a aplicação da conta 3914529226.

## Redesign da loja — etapas 0, 1 e 2 (09/12/2026)
Detalhes em `docs/LOJA_REDESIGN.md` (seção Andamento).
- Migration 0022 aplicada em produção (versão `20261209021714`), só acréscimos. `morge` conferida antes/depois:
  idêntica (nova coluna `storefront_published = true`).
- Nova tela "WhatsApp e divulgação" com a Mensagem de boas-vindas ORDENA (gerar, editar, copiar, restaurar).
- Testes: `test:db` 375 asserções OK, `test:billing` 90/90, vitest 52/52, navegador simulado 21/21, build OK.
- Pendente: validar a tela com login real numa loja `qa-*`; etapas 3 a 9.

## WhatsApp — fase 1: link wa.me estruturado (08/12/2026)
- **Configurações → WhatsApp:** número comercial salvo só com dígitos e DDI 55 (validado no navegador e no banco: 55 + DDD + fixo de 8 dígitos ou celular 9 + 8 dígitos; número inválido é recusado com mensagem clara, cadastro inicial também) e `tenant_settings.whatsapp_mode` = `link` (padrão) | `off` | `cloud_api` (reservado para a API oficial da Meta; hoje equivale a `link`, nenhuma credencial guardada). Link "Testar o link no WhatsApp".
- **Pedido confirmado (vitrine):** o pedido é gravado primeiro (`place_order`, fonte da verdade); se a loja tem número válido, envio ativo e o recurso do plano, a tela mostra o botão principal **"Enviar pedido no WhatsApp da loja"** (`wa.me/<número>?text=<encodeURIComponent(mensagem)>`; não abre mais pop-up automático). Mensagem montada no banco (migration 0020): cabeçalho, `*Pedido #N*`, itens com quantidade/valor, adicionais e `_Obs.: …_`, subtotal, desconto, taxa de entrega (omitida na retirada), `*Total*`, bloco `*Entrega:*` (cliente, endereço, referência) ou `*Retirada no balcão:*` (cliente), `*Pagamento:*` com troco e "Aguardo a confirmação. Obrigado!". Valores em R$ no formato brasileiro independentemente do locale do servidor.
- **Segurança:** todo texto do cliente (nome, endereço, observações, adicionais) vira uma linha sem `* _ ~ \`` nem caracteres de controle — ninguém consegue forjar um "*Total: R$ 0,00*" na mensagem. Funções internas sem acesso para `anon`/`authenticated`. Nada de telefone/nome em logs (sem `console.*`; erros do banco com texto fixo).
- **Painel de pedidos:** no detalhe do pedido, se o telefone do cliente é válido, ações de 1 toque que abrem o WhatsApp do cliente com a mensagem pronta: "Em preparo", "Saiu para entrega" (só entrega) e "Pronto para retirada" (só retirada), com o primeiro nome sanitizado.
- Testes: `test:db` 178/178 (37 novas: validação de número, modo off/link/cloud_api, formato completo da mensagem, entrega x retirada, tentativa de forjar linhas, permissões), `npm test` 20/20 (`src/lib/whatsapp.test.ts`), `test:billing` 80/80, typecheck e build. Produção verificada: morge segue com o botão ativo, mensagem no novo formato.
- **Avisos de status personalizados (08/12/2026):** textos mais amigáveis com primeiro nome e número do pedido em negrito e a identidade da loja — "Em preparo" cita *Nome da Loja* (via *ORDENA*), com texto alternativo quando o nome da loja não está disponível; "Saiu para entrega" (só entregas) e "Pronto para retirada" (só retiradas). Primeiro nome e nome da loja sanitizados (sem quebras de linha nem `* _ ~ \``, asteriscos sempre em pares) e mensagem codificada com `encodeURIComponent`. `npm test` 25/25.
- Fase 2 (futuro): `whatsapp_mode = 'cloud_api'` com envio automático pela API oficial (credenciais só em secrets das Edge Functions).

## Não validado (depende de terceiros/proprietário)
- Deploy na Vercel: feito em 06/12/2026 (commit 6503ca5). Teste de navegador em produção 9/9: vitrine, pedido gravado antes do wa.me, pedido no painel, telas MASTER, sem erros JS.
- Mercado Pago sandbox ponta a ponta — assinatura do simulador validada; pagamento real #193044522983 aprovado mas recusado (401) por segredo desalinhado. Aguarda `MP_WEBHOOK_SECRET` da aplicação da conta 3914529226 (pausado em 09/12).
- E-mails de Auth (confirmação, redefinição, convite `staff-invite`) — aguardam SMTP próprio.

## Contas e dados de QA (homologação)
| Conta | Acesso |
|---|---|
| `qa.owner@ordena.test` | proprietário da loja de QA (`qa-loja-*`) |
| `qa.staff@ordena.test` | cozinha na loja de QA |
| `qa.courier@ordena.test` | entregador na loja de QA |
| `qa.admin@ordena.test` | `platform_admin` (não `platform_owner`) — dono dos estabelecimentos de teste do simulador |
| `teste-<papel>-teste-basic-…@example.com` (4) | criadas pela função `admin-test-users` só no estabelecimento de teste |

Segurança das credenciais: senhas aleatórias (≥ 96 bits) geradas no ambiente de trabalho, nunca versionadas nem
exibidas; ao banco foi enviado apenas o hash bcrypt. E-mails em domínios reservados (`.test`, `example.com`), sem
caixa postal real. Nenhuma conta de QA tem acesso a estabelecimento real.
**Remoção antes da produção:** `supabase/scripts/remove_qa_data.sql` (transação única, mostra prévia, aborta se
alguma conta de QA estiver ligada a estabelecimento real; testado localmente, inclusive o caso de aborto).

**Removidas em produção em 07/12/2026.** As 12 contas de QA foram apagadas com `remove_qa_data.sql` (ensaio com
rollback antes, depois execução real). Verificado após a remoção: 0 contas de QA, 1 administrador de plataforma (o
`platform_owner` real), planos, versões, direitos, permissões, modelos de papéis e configurações idênticos aos de antes
(mesmo hash). As senhas de QA guardadas no ambiente de trabalho foram apagadas. Consequência: `npm run test:e2e` e
`npm run test:e2e:ops` não rodam mais contra produção; para voltar a usá-los, criar um projeto Supabase separado de
homologação com as migrations e novas contas de QA.

**Loja de QA de cobrança (`qa-billing`) removida em 08/12/2026.** Backup prévio dos dados de teste (fora do repositório);
remoção em transação única com travas (só a loja `qa-billing` e o usuário `qa.billing@ordena.test`, aborta se houver
vínculo com outra loja): loja, assinatura, eventos, cobranças, papéis, membros e registros de auditoria da loja, e o
usuário de QA. Verificado depois: só a loja real `morge` (teste até 17/12, 0 cobranças, intacta), 0 contas de QA,
planos e direitos com o mesmo hash de antes.

**Loja de QA `qa-e2e-billing` removida em 09/12/2026.** Backup prévio (fora do repositório, permissão 600); remoção num
único bloco com travas (confere id + slug `qa-e2e-billing` + dono, usuário `qa.e2e.billing@ordena.test`, aborta se for a
morge, se o usuário tiver outra loja ou se a loja tiver outros membros; exige exatamente 1 loja e 1 usuário removidos):
loja e dependências em cascata, auditoria da loja e o usuário de QA. Verificado depois: só a loja `morge` (teste até
17/12, 0 cobranças, 1 membro), 0 contas de QA, 0 resíduos da loja, hashes de planos e direitos inalterados.

**Loja de QA `qa-vitrine-1209` (etapa 3 da nova loja pública) criada e removida em 09/12/2026.** Usada para validar a
nova vitrine no celular com `scripts/e2e-storefront.mjs` (45/45 no build local e em ordenaapp.com.br). Backup prévio
fora do repositório (permissão 600, dados + 5 imagens); imagens apagadas do storage; loja, usuário
`qa.vitrine@ordena.test`, identidades e auditoria da loja removidos com travas. Verificado: 0 resíduos, só a `morge`
(intacta: mesmos hashes de loja, assinatura, configurações, produtos e vitrine), planos e versões inalterados.
Testes: vitest 66, `test:db` 375, `test:billing` 90/90, simulação da tela de divulgação 21/21.

**09/12/2026 — `morge` com taxa de entrega R$ 5,00 e etapa 4 (prévia do link por loja) no ar.** A taxa foi pedida pelo
proprietário (só essa coluna mudou; conferido na vitrine e na cotação do servidor, sem enviar pedido). Prévia do link:
`api/loja.ts` + `src/lib/storeMeta.ts`; `scripts/check-link-preview.mjs` 21/21 em ordenaapp.com.br. Testes: vitest 79,
`test:db` 375, `test:billing` 90/90.

**09/12/2026 — etapa 5 (assistente de criação de loja) no ar.** Lojas novas nascem em preparação e são publicadas
pelo dono na revisão final; lojas existentes (incluindo a `morge`) seguem publicadas e intactas (mesmos hashes).
Migration `0023` aplicada após comparar as funções de produção com o banco local. Testes: vitest 87, `test:db` 409,
`test:billing` 90/90, `scripts/e2e-wizard.mjs` 30/30 em ordenaapp.com.br, prévia do link 21/21. Lojas de QA
`qa-assistente-l1/l2/l3/p1` e a conta `qa.assistente@ordena.test` removidas após backup (fora do repositório); 0 resíduos.
Detalhes em `docs/LOJA_REDESIGN.md`.

**09/12/2026 — etapa 6 (edição em massa e reordenação do cardápio) no ar.** Migration `0024` (só funções novas) aplicada
depois de `test:db` local; definições conferidas byte a byte com o banco local. Edição em massa sem exclusão (desativar
preserva pedidos antigos), prévia de preço no servidor, setas de ordem, grupo pronto de tamanhos. Testes: vitest 95,
`test:db` 462, `test:billing` 90/90, `scripts/e2e-menu.mjs` 35/35 em ordenaapp.com.br, prévia do link 21/21. Lojas
`qa-cardapio-*` e a conta `qa.cardapio@ordena.test` removidas após backup (fora do repositório); 0 resíduos; `morge`
intacta. Detalhes em `docs/LOJA_REDESIGN.md`.

**09/12/2026 — etapa 7 (importação de cardápio por CSV e Excel) no ar.** Migration `0025` (aditiva: tabelas de rascunho
com RLS só de leitura + funções) aplicada depois de `test:db` local; definições, constraints e grants conferidos com o
banco local. Leitura da planilha no navegador (sem executar fórmulas), revisão obrigatória antes de gravar,
anti-duplicidade, limite do plano tudo-ou-nada, nada apagado. Testes: vitest 111, `test:db` 527, `test:billing` 90/90,
`scripts/e2e-import.mjs` 58/58 em ordenaapp.com.br, prévia do link 21/21. Lojas `qa-importa-*` e contas
`qa.importa*@ordena.test` removidas após backup (fora do repositório); 0 resíduos; `morge` intacta. Detalhes em
`docs/LOJA_REDESIGN.md`.

**09/12/2026 — etapa 8 (importação de cardápio por PDF e foto com IA) publicada, aguardando a chave.** Migration `0026`
(aditiva: bucket privado `tenant-imports`, orçamento da IA em `private.*` e funções) aplicada depois de `test:db`
local. Funções, constraints, bucket, políticas e grants foram conferidos com o banco local. Publicada a Edge Function
`menu-import-extract` (Gemini `gemini-3.5-flash-lite`, chave só em `GEMINI_API_KEY`). O teto é de US$ 10/mês, com
reserva prévia do custo máximo, aviso em 80% e bloqueio em 100% (orientando para planilha ou cadastro manual). Por
loja, o limite é de 5 leituras por dia e US$ 2 por mês. O arquivo é apagado logo após a leitura e há varredura de
sobras. A validação anti-invenção roda no servidor, e a revisão é obrigatória antes de gravar. Testes: vitest 132,
`test:db` 588, `test:billing` 90/90, `test:ai` 50, `scripts/e2e-import-ai.mjs` 36/36 e `scripts/e2e-import.mjs`
58/58 em ordenaapp.com.br (sem chamar a IA), prévia do link 21/21. Lojas e contas de QA removidas após backup; 0
resíduos; `morge` intacta. **Pendente:** o proprietário salvar `GEMINI_API_KEY`; depois, poucas leituras reais numa
loja `qa-*`. Detalhes em `docs/LOJA_REDESIGN.md`.

**09/12/2026 — etapa 8 ativada e etapa 9 (validação final) concluída.** Com a chave `GEMINI_API_KEY` salva pelo
proprietário, foram feitas 3 leituras reais (2 PDFs e 1 foto) em lojas `qa-*`, ao custo total de US$ 0,0047. A
anti-invenção foi confirmada com a IA real (instrução escondida ignorada, preço ausente em branco, medidas não viram
preço, duplicado pulado), e os arquivos foram apagados do bucket privado. Corrigido o CORS das Edge Functions (origem
com barra final bloqueava no navegador todas as funções, inclusive assinatura e convite de equipe), commit `fa8e231`.
Bateria final: vitest 132, typecheck, `test:db` 588, `test:billing` 90/90, `test:ai` 50, build, `npm audit` 0; E2E em
ordenaapp.com.br 200/200 (vitrine 45, assistente 30, cardápio 35, importação 58, IA 32); prévia do link 21/21; sem
segredos no repositório, histórico ou bundle; RLS e acessos anônimos conferidos. Limpeza: todas as lojas/contas de QA,
imagens, credenciais e 1.652 registros de auditoria órfãos de QA (com autorização) removidos após backup; 0 resíduos de
QA. A `morge` ficou com os mesmos hashes, 3 pedidos e 0 escritas. Relatório consolidado das etapas 0 a 9 em
`docs/LOJA_REDESIGN.md`.

**09/12/2026 — polimento, ciclo 1 (vitrine e cardápio no celular) no ar (commit `cd7e402`).** Só tela, sem mudança de
banco, RPC ou formato do carrinho salvo. Esqueleto com a forma da vitrine no carregamento; confirmação "✓ item no
carrinho" e contador que pulsa ao adicionar (também nos combos, que antes não davam retorno); esgotado com selo, foto em
cinza e texto legível; aviso de loja fechada no topo e no produto com o horário de hoje; tamanho obrigatório de produto
com preço base zero mostra o preço em vez de "+" (regra `optionPrice` com teste); faixa de categorias com alvo de toque
de 40 px, borda esmaecida e destaque estável durante a rolagem; atalho "+" nos cartões; contraste do preço riscado e do
selo de oferta; animações desligadas com "reduzir movimento". Bundle: vitrine +1,2 kB gzip, CSS +0,65 kB gzip, bundle
principal inalterado, sem dependências novas. Testes: vitest 135, typecheck, `test:db` 588, `test:billing` 90/90,
`test:ai`, `npm audit` 0, `scripts/e2e-storefront.mjs` 49/49 (4 verificações novas) no build local e em
ordenaapp.com.br, prévia do link 21/21. Loja `qa-vitrine-c1` e conta `qa.c1.vitrine@ordena.test` removidas após backup
fora do repositório; 0 resíduos; `morge` com os mesmos hashes, 3 pedidos e 0 escritas.

**10/12/2026 — polimento, ciclo 2 (painel do lojista: revisão, edição em massa e loja em preparação) no ar (commit
`a63c227`).** Só tela, sem mudança de banco, RPC ou contratos dos testes. Revisão da importação (planilha, PDF e foto):
filtros com estado acessível, cartão com hierarquia mais clara (ignorados esmaecidos e riscados, sem preço com borda
âmbar), campo de preço vazio com "Falta o preço" e `aria-invalid` em vez de 0, preço já lido formatado ("52,50"),
trecho "Lido no arquivo" destacado. Barra fixa diz em uma linha o que falta para importar (regra `reviewBlockers` com
teste, inclusive atualização apontando para produto que não existe mais) e tem atalho "Ver itens com aviso". Aviso
"Loja em preparação" (componente `PreparingBanner`, reaproveitado do painel inicial) no cardápio e na importação.
Cardápio: linha de produto legível no celular (nome em até 2 linhas, foto oculta abaixo de 400 px, inativo em cinza),
barra de ações em massa em grade sem estourar a tela, "Limpar seleção", estado "Aplicando…" e prévia de reajuste com a
diferença por item. Avisos (toasts) no topo respeitando o entalhe, com ícone de sucesso/erro. Bundle (gzip): cardápio
+0,26 kB, importação +0,53 kB, painel −0,32 kB, novo bloco de 0,83 kB, CSS +0,17 kB, principal +0,25 kB; sem
dependências novas. Testes: vitest 140, typecheck, `test:db` 588, `test:billing` 90/90, `test:ai`, `npm audit` 0, build;
E2E no build local e em ordenaapp.com.br: cardápio 37/37 e importação 61/61 (5 verificações novas), assistente 30/30, IA
32/32; prévia do link 21/21. 13 lojas `qa-*` e 5 contas `qa.c2.*` removidas após backup fora do repositório; 0 resíduos.
`morge`: loja, produtos e 3 pedidos com os mesmos hashes e 0 escritas do QA. As configurações da loja foram alteradas
em 09/12 às 21:08 UTC, num intervalo sem atividade de QA e com a sessão do proprietário ativa (alteração do próprio
painel, não do ciclo); vitrine publicada e cardápio visível.

**10/12/2026 — polimento, ciclo 3 (carrinho, checkout e WhatsApp no celular) e ajustes de repositório/storage no ar
(commit `9af5f77`).** Só tela, sem mudança de banco, RPC, mensagem do WhatsApp ou formato do carrinho salvo. Carrinho
com quantidade visível entre "−" e "+" (alvos de 36 px, "−" desativado em 1), "Remover" com texto e "Adicionar mais
itens". Checkout em seções ("Como você quer receber?", "Seus dados", "Endereço de entrega", "Pagamento", "Resumo");
entrega/retirada em cartões com taxa e tempo; rótulo do pagamento conforme o tipo ("Pagamento na entrega/retirada") e
aviso de que nada é cobrado agora; telefone incompleto e troco menor que o total avisados no próprio campo (regras
`phoneIssue`/`changeIssue` com teste, mesma faixa do servidor); troco aceita "1.000,00" (antes virava valor inválido);
cupom aplicado confirmado; erros do servidor (pedido mínimo, região) em destaque no resumo com atalho para adicionar
itens; botão "Registrar pedido" fixo no rodapé com o total e o motivo quando está bloqueado. Confirmação com valor,
recebimento e pagamento, e o WhatsApp como "último passo" em destaque. Acompanhamento com etapas por tipo de pedido
(`trackingSteps` com teste) e aviso de cancelado. Novos `public/robots.txt` (bloqueia painel, conta e `/pedido/`),
`public/sitemap.xml` (início, termos, privacidade) e `public/favicon.ico` (16/32/48 px, gerado do ícone atual). Removido
o arquivo vazio `tenant-public/d96c151e…/.emptyFolderPlaceholder`, de loja QA antiga já apagada (sem dono, a API de
storage não permitia apagar; usada a liberação `storage.allow_delete_query` do próprio Supabase só nessa transação e
nessa linha). Bundle (gzip): vitrine +1,36 kB, acompanhamento +0,69 kB, CSS +0,18 kB, principal +0,03 kB; sem
dependências novas. Testes: vitest 146, typecheck, `test:db` 588, `test:billing` 90/90, `test:ai`, `npm audit` 0,
build; `scripts/e2e-storefront.mjs` 57/57 (8 verificações novas) no build local e em ordenaapp.com.br; botão e mensagem
do WhatsApp conferidos em produção com número fictício na loja de QA; prévia do link 21/21; robots/sitemap/favicon com
200 e tipo correto. Lojas `qa-vitrine-c3l`/`qa-vitrine-c3p` e 2 contas `qa.c3.*` removidas após backup fora do
repositório; 0 resíduos (nenhum objeto vazio ou órfão no storage). `morge` com os mesmos hashes do início do ciclo, 3
pedidos e 0 escritas.

**10/12/2026 — impressão de pedidos (comanda) no ar (commit `a3584c0`, migrations `0027` e `0028`).** Disponível em todas
as lojas, em qualquer plano (sem trava de recurso). Ao clicar em "Confirmar pedido", a comanda é preparada num iframe
oculto ainda no gesto do clique (sem janela pop-up, nada a bloquear) e a caixa de impressão do navegador abre assim que o
servidor confirma; se a confirmação falhar, nada é impresso. Todo pedido tem o botão "Imprimir" / "Reimprimir" (a
reimpressão sai marcada "*** REIMPRESSÃO ***"; o histórico de impressão fica só no aparelho, sem alterar a tabela de
pedidos). Em Configurações, o cartão "Impressão de pedidos" liga/desliga o automático, escolhe o papel (bobina térmica
80 mm padrão, 58 mm ou A4) e o número de vias (1 a 3), e imprime uma página de teste sem inventar pedido. A comanda
(`src/lib/ticket.ts`, puro e testado) traz loja, número, data/hora, modalidade em destaque (ENTREGA, RETIRADA,
BALCÃO / RETIRADA para pedido lançado no painel, BALCÃO / MESA), cliente, telefone, endereço e referência, itens com
quantidade, tamanho e adicionais agrupados pelo nome do grupo, observações do item e do pedido, subtotal, desconto, taxa,
total, pagamento (pago/a receber) e troco a levar; todo texto do cliente é escapado. Banco: tabela nova
`tenant_print_settings` (nenhuma linha existente alterada; loja sem registro usa o padrão: automático ligado, 80 mm, 1
via), RLS com leitura por membro ativo e gravação só com `settings.edit` em loja não cancelada, autor carimbado pelo
servidor, sem exclusão pela API e nada para visitante. Bundle: novo bloco de 3,6 kB gzip carregado só em Pedidos e
Configurações; principal +0,05 kB; sem dependências novas. Testes: vitest 162 (16 da comanda), typecheck, `test:db` 606
(18 de impressão: isolamento entre lojas, atendente sem `settings.edit`, visitante, loja cancelada, plano basic,
privilégios mínimos e configurações das lojas existentes intactas), `test:billing` 90/90, `test:ai`, `npm audit` 0,
build; `scripts/e2e-print.mjs` 32/32 no build local e em ordenaapp.com.br (lojas de QA no plano basic, conferindo o
conteúdo real da comanda, 80/58 mm/A4, 2 vias, reimpressão, automático desligado, celular e isolamento com outra conta);
prévia do link 21/21. Lojas `qa-impressao-*` e 3 contas `qa.impressao.*` removidas após backup fora do repositório; 0
resíduos. `morge`: mesmos hashes (configurações, loja, produtos), 3 pedidos e 0 escritas; sem registro de impressão, ou
seja, usa o padrão (automático ligado) e pode desligar em Configurações.

**10/12/2026 — Ciclo 4: fila de pedidos mais rápida de ler e de operar (commit `8eaecc8`, sem alteração no banco).**
Cartões de Pedidos com número em destaque, tempo de espera ("agora", "há 7 min") que fica âmbar/vermelho quando o pedido
demora (pendente: 5/10 min; em andamento: 40/60 min; borda lateral na mesma cor), ícone da modalidade com o bairro da
entrega, total, cliente, resumo dos itens ("2x Pizza, 1x Refri +1"), pagamento (pago/a receber e forma), "levar troco
R$ X", sinal de observação e selo "impressa". A próxima etapa fica no próprio cartão ("Confirmar", "Iniciar preparo",
"Pronto", "Saiu p/ entrega", "Concluir", "Entregue"), com as mesmas regras do servidor (`nextActions` em
`src/lib/orderQueue.ts`, puro e testado) e só para quem tem a permissão do papel; ao lado, imprimir/reimprimir a
comanda. Botões com carregamento e bloqueio de clique duplo (uma chamada só); confirmar e imprimir esperam as
preferências de impressão carregarem (evita papel errado logo ao abrir a tela). Retorno de impressão: "Comanda #N
enviada/reenviada para a impressora", erro claro se a caixa de impressão não abrir (inclusive na confirmação: "Pedido
confirmado, mas a impressão não abriu"), selo "comanda impressa às HH:MM". Janela do pedido em blocos Cliente
(telefone formatado), Recebimento (endereço em uma linha e referência; retirada/consumo no local) e Pagamento (troco
para X · levar Y), observação do pedido em destaque no topo e do item em âmbar, hora do pedido e espera; a janela
acompanha o pedido em tempo real. Título da aba do navegador com os pendentes ("(2) Pedidos · ORDENA") e aviso no
cabeçalho; no celular, atalhos das etapas com contagem e ação principal larga; no computador, colunas com largura
mínima (antes os cartões ficavam espremidos em 5 colunas). Rótulos da janela ("Confirmar pedido", "Imprimir",
"Reimprimir", "Marcar pronto"…) e avisos existentes preservados. Bundle: tela de Pedidos 4,3 → 7,3 kB gzip (carregada
só no painel); principal +0,03 kB; sem dependências novas. Testes: vitest 177 (15 novos da fila), typecheck,
`test:db` 606, `test:billing` 90/90, `test:ai`, `npm audit` 0, build; novo `scripts/e2e-orders.mjs` 34/34 e
`scripts/e2e-print.mjs` 32/32 no build local e em ordenaapp.com.br (lojas de QA basic/pro; confirmação pelo cartão com
impressão automática, clique duplo, reimpressão, detalhes, fluxo entrega e retirada até concluir, finalizados, pedido
novo em tempo real, celular); prévia do link 21/21. Lojas `qa-fila-l/p/o` e 3 contas `qa.fila.*` removidas após backup
fora do repositório; 0 resíduos. `morge`: configurações, loja, produtos e arquivos com os mesmos hashes e 3 pedidos;
durante o ciclo o próprio proprietário marcou o pedido #3 como pronto e confirmou o pagamento do #2 pelo painel
(10/12 01:15–01:16 UTC, conta membro da loja), por isso o hash dos pedidos mudou; nenhuma escrita de QA na morge.

**10/12/2026 — Ciclo 5: Resumo do dia e fechamento de turno (commit `ccfb1d4`, sem alteração no banco e sem IA).**
Nova tela "Resumo do dia" (`/app/<loja>/resumo`, no menu logo abaixo de Pedidos e com atalho "Resumo do dia e
fechamento" no Início), para quem já vê Pedidos (`orders.view` + recurso `order_management`, mesmos acessos da fila).
Escolha de Hoje/Ontem/data e de "Dia inteiro" ou "Turno" (ex.: 18:00–02:00, virando a noite), sempre no fuso da loja
(`tenants.timezone`), e não no do aparelho; o horário do turno fica lembrado só no aparelho. Mostra: vendas e pedidos
válidos, ticket médio com primeiro e último horário, pago x a receber, cancelados (quantidade, valor e motivo),
pagamentos por forma (pedidos, total, pago, a receber e estornado, com linha de total), dinheiro pago (caixa) e troco
levado em entregas, modalidades com taxas de entrega, itens/descontos/taxas, e um aviso "Antes de fechar, confira" com os
pedidos ainda em andamento e os concluídos sem pagamento confirmado (ou "Tudo conferido"). Atualiza sozinho quando os
pedidos mudam (tempo real, só da própria loja) e imprime o comprovante de fechamento pela mesma camada das comandas
(papel das preferências: 80/58 mm ou A4; com campo "Conferido por"). Regras iguais às do servidor: vendas = pedidos não
cancelados criados no período (conferido no E2E contra `dashboard_summary` e `report_sales`); pago/a receber/estornado
conforme `payment_status`; o cálculo é feito no navegador a partir dos pedidos que o usuário já lê pela RLS
(`src/lib/shiftReport.ts`, puro e testado, com fuso e horário de verão). Ranking de produtos, categorias e horários
não entrou, porque continua sendo recurso dos Relatórios avançados. Ajustes mínimos na camada de impressão: tipo
`shift` no aviso de impressão e `BASE_CSS`/`PAYMENT` exportados de `ticket.ts` (comandas idênticas). Bundle: tela nova
de 6,5 kB gzip carregada só ao abrir; principal +0,06 kB; Pedidos e impressão inalterados; sem dependências novas.
Testes: vitest 194 (17 novos do resumo), typecheck, `test:db` 606, `test:billing` 90/90, `test:ai`, `npm audit` 0,
build; novo `scripts/e2e-shift.mjs` 32/32 no build local e em ordenaapp.com.br (6 pedidos em situações diferentes:
entrega em dinheiro com troco, Pix concluído sem pagamento, Pix pago em andamento, cancelado com motivo, cartão
estornado e pendente; valores conferidos célula a célula, comprovante impresso, atualização em tempo real, ontem
vazio, turnos, celular sem rolagem lateral e isolamento com outra conta); regressões `scripts/e2e-print.mjs` 32/32 e
`scripts/e2e-orders.mjs` 34/34 no local e em produção; prévia do link 21/21. Lojas `qa-resumo-l/p/o/m/n` e 5 contas
`qa.resumo.*` removidas após backup fora do repositório; 0 resíduos (lojas, contas, preferências de impressão,
lançamentos financeiros e storage). `morge`: configurações, loja, produtos, pedidos e arquivos com os mesmos hashes do
fim do ciclo 4; 0 escritas.

**10/12/2026 — Design System, Fase A (auditoria) e Fase B (base visual) (commit `1e6dda8`, sem alteração no banco).**
Fase A: a auditoria visual completa foi feita sem alterar nada e aprovada junto com o plano B→G e três decisões:
botão primário grafite no painel e laranja nos destaques públicos; menu do painel em grupos (Operação, Cardápio,
Vendas & Clientes, Financeiro & Relatórios, Loja & Equipe), a fazer na Fase D; e uma página interna de referência sem
link no menu. O relatório está em `docs/design-system/FASE-A-AUDITORIA.md`.
Fase B: Manrope 400/500/600/700/800 passou a ser hospedada no próprio site (`@fontsource/manrope`, só o subconjunto
latin, `font-display: swap`). Antes o código pedia a Inter, que nunca era carregada, e o texto caía na fonte do sistema
de cada aparelho. A Plus Jakarta Sans 800 continua só no logotipo, conforme o manual da marca.
Tokens novos no `@theme` (`src/index.css`):
- cores oficiais `ink` #1C1917, `brand-600` #EA580C e `paper` #FAFAF9;
- `surface`, `line`, `line-strong` e `muted`;
- estados `success`, `warning`, `danger` e `info`, com os mesmos valores já usados nas telas;
- escala tipográfica `display`/`h1`/`h2`/`h3`/`body`/`caption`;
- raios `control`/`card`/`sheet`, elevação `e1`–`e3` e easing.
O foco visível passou a usar o laranja oficial (3,6:1 sobre branco) e os campos deixaram de apagar o contorno
(`outline-none`). A borda dos campos usa `line-strong` (3,3:1, WCAG 1.4.11). Página `/app/<loja>/design-system`:
lazy, fora do menu, sem consultas ao banco e só com rótulos ilustrativos.
As outras telas não mudaram de estrutura nem de texto. Bundle principal +0,11 kB gzip e CSS +0,9 kB gzip; as fontes
são 5 arquivos woff2 de ~14 kB, baixados sob demanda.
Testes:
- vitest 194, typecheck, `test:db` 606, `test:billing` 90/90, `test:ai`, `npm audit` 0, build;
- E2E local e em ordenaapp.com.br: `e2e-shift` 32/32, `e2e-print` 32/32 e `e2e-orders` 34/34. No local, a primeira
  execução do `e2e-shift` deu 31/32: a atualização em tempo real do "Pago" não chegou em 15 s. Repetido numa loja
  nova, deu 32/32, e passou em produção; a Fase B não altera lógica;
- prévia do link 21/21;
- capturas em iPhone e desktop: Manrope carregada nos 5 pesos, sem rolagem lateral, sem erros de JS, página de
  referência ausente do menu.
Lojas `qa-ds-a…f` e 6 contas `qa.ds.*` removidas após backup fora do repositório; 0 resíduos. `morge` com os mesmos
hashes (configurações, loja, produtos, 3 pedidos, arquivos) e 0 escritas.

**10/12/2026 — Design System, Fase C (peças comuns) (commit `b7eed73`, sem alteração no banco, RLS ou impressão).**
Peças em `src/components/ui.tsx`, sobre os tokens da Fase B, com as mesmas exportações de antes:
- campos com 16 px no celular (o iPhone não dá zoom ao tocar) e 14 px a partir de `sm`; foco laranja visível e borda
  `line-strong`; erro em `danger`;
- `Modal` acessível: foco preso (Tab/Shift+Tab), ESC fecha só o diálogo do topo, foco volta para quem abriu, rolagem
  do fundo travada, animação que respeita "reduzir movimento";
- `confirmAction`: confirmação própria (`alertdialog`) no lugar do `window.confirm`. As 11 confirmações nativas
  (simulador, planos, equipe, assinatura, divulgação, financeiro, importação, categorias, produtos, combos, LGPD)
  foram trocadas; em ações destrutivas o foco começa em "Cancelar". ESC ou clique fora = cancelar;
- `Menu` (setas, Home/End, ESC), `SegmentedControl` (`aria-pressed`), `IconButton` (≥ 40 px, com nome),
  `ButtonLink`, `Alert` com botão "Fechar aviso", `Skeleton`/`SkeletonList`, `Empty` com ícone, orientação e ação;
- avisos (toasts) com botão de fechar, região "Notificações", erros anunciados de imediato e mantidos por 7 s.
A página `/app/<loja>/design-system` mostra todas as peças, sem dados reais.
Correções encontradas durante os testes (registradas com honestidade):
- Cardápio: ao abrir um produto, os adicionais chegam do servidor depois. Se a pessoa clicasse em "Tamanhos"/"Grupo"
  ou em Salvar antes disso, a resposta apagava o que foi adicionado, e um Salvar rápido podia apagar os adicionais
  existentes (salvar substitui o conjunto). Agora a edição e o Salvar ficam bloqueados até a leitura terminar
  ("Carregando adicionais…"); se a leitura falhar, nada é salvo;
- Vitrine: sem região escolhida, o checkout não envia mais uma cotação de entrega que sempre voltava 400 (a mensagem
  na tela é a mesma), e uma cotação antiga (ex.: entrega → retirada) não sobrescreve mais a nova;
- Resumo do dia: recarrega uma vez quando a escuta em tempo real fica ativa. É uma medida defensiva: houve uma falha
  intermitente local no "pago reflete no resumo", mas a causa não foi comprovada.
E2E: novo `scripts/e2e-ui.mjs` (iPhone e desktop, sem escrita no banco); `e2e-menu`/`e2e-import` passaram a usar a
confirmação própria (e checam o foco em "Cancelar"); `e2e-wizard` espera a cotação terminar antes de ler o total;
`check-link-preview` aceita "Taxa de entrega a partir de R$" (a morge passou a ter regiões de entrega).
Bundle principal 157,9 kB gzip (+2,7 kB) e CSS +0,6 kB gzip.
Testes:
- vitest 194, typecheck, `test:db` 606, `test:billing` 90/90, `test:ai`, `npm audit` 0, build;
- E2E local: ui 70/70, shift 32/32, print 32/32, orders 34/34, import 62/62, storefront 57/57, menu 38/38 e wizard
  29/29. Antes das correções acima, menu (36/38) e wizard (28/29) falhavam; storefront também falhou uma vez (56/57,
  pelo 400) e shift (31/32);
- E2E em ordenaapp.com.br: ui 70/70, shift 30/30, print 27/27, orders 34/34, storefront 57/57, menu 38/38,
  import 62/62, wizard 30/30, prévia do link 21/21.
Morge: entre 03:12 e 03:18 UTC a própria dona usou a loja (pedidos atualizados, 2 imagens, regiões de entrega e
configurações; todas as ações auditadas foram feitas por uma conta membro, nenhuma por QA). Os novos hashes ficaram
iguais antes e depois da limpeza, sem nenhuma escrita dos testes; `morge-check`: cardápio visível, 0 escritas.
22 lojas de QA e 22 contas `qa.dsc.*` foram removidas após backup fora do repositório, com 0 resíduos. Backup do
código anterior: `pre-fase-c-3afe788.bundle`.

**10/12/2026 — Design System, Fase D (estrutura e navegação) (commit `97aa3fa`, sem alteração no banco, RLS ou impressão).**
`src/components/PanelShell.tsx` é a estrutura comum ao painel do estabelecimento e ao MASTER, com uma única lista
de navegação que muda conforme a largura:
- **celular (< 768 px):** barra superior com o nome da loja e o perfil, mais uma barra de atalhos fixa embaixo
  (até 4 itens + "Menu"). Prioridade: Início, Pedidos, Cardápio, Resumo; a Cozinha e as Minhas entregas entram para
  quem não tem os anteriores. Itens bloqueados pelo plano não viram atalho. "Menu" abre a gaveta com o menu completo;
- **tablet (768–1023 px, ex.: iPad em retrato):** trilho de ícones de 72 px. O nome continua sendo o nome do link
  (leitores de tela) e aparece como dica. "Abrir menu completo" abre a gaveta. Antes, abaixo de 1024 px a navegação
  sumia e só restava a gaveta;
- **desktop (≥ 1024 px):** barra lateral completa. A página atual é rolada para dentro da lista, que é longa;
- **gaveta (`Drawer` em `ui.tsx`):** usa o mesmo `useDialog` da Fase C (foco preso, Esc, foco devolvido, rolagem do
  fundo travada). O "Fechar menu" tem 44 px e fica dentro do painel; antes o X ficava fora. Navegar fecha a gaveta;
- **alvos de toque:** 44 px no celular, no tablet e na gaveta.
Menu do estabelecimento nos 5 grupos aprovados na Fase A. Cada grupo é uma lista com nome acessível:
- Operação: Pedidos, Resumo do dia, Cozinha, Entregas, Minhas entregas;
- Cardápio: Cardápio, Combos, Estoque;
- Vendas & Clientes: Promoções, Cupons, Clientes, CRM, WhatsApp e divulgação;
- Financeiro & Relatórios: Financeiro, Relatórios, Análises;
- Loja & Equipe: Configurar loja, Configurações, Equipe, Plano e assinatura.
"Início" fica no topo, fora dos grupos. Rótulos, rotas, permissões, cadeado de plano e o nome "Menu do
estabelecimento" são os mesmos de antes (contrato do `e2e-shift`).
Correções:
- Fundo da barra lateral: a coluna branca tinha a altura da janela e acabava ao rolar. Medido na página de
  referência (1280×860): 860 px de coluna numa página de 3.473 px. Agora a coluna estica até o fim da página
  (3.473/3.473) e o conteúdo dela fica preso no topo da tela;
- MASTER: mesmo padrão em tom escuro, com a mesma largura do painel (`max-w-6xl`). Antes era uma barra superior sem
  versão para celular;
- as barras fixas do Cardápio (ações em massa) e da Importação usam `--panel-bottom` para ficar acima da barra de
  atalhos do celular;
- logotipo da gaveta com alvo de 44 px.
E2E:
- novo `scripts/e2e-nav.mjs`, 180 verificações em 5 tamanhos: iPhone 13, iPad Mini e iPad Pro 11 em retrato, iPad
  Mini em paisagem e 1280×860. Cobre os grupos, o trilho, a gaveta (Tab, Esc, foco, 44 px), os atalhos, o
  `aria-current`, o fundo da coluna, o conteúdo acima da barra de atalhos, a falta de rolagem lateral e a ausência de
  escritas no banco. O MASTER roda com o Supabase simulado no navegador: nenhuma chamada real e nenhum acesso de
  administrador concedido;
- `scripts/ui-mock/divulgacao.mjs` estava desatualizado desde a Fase C: ainda aceitava o `window.confirm` e não
  simulava a prévia da equipe. Falhava também contra a produção da Fase C. Foi corrigido e voltou a 21/21.
Bundle principal 159,4 kB gzip (+1,5 kB) e CSS 11,9 kB gzip (+0,4 kB).
Testes:
- vitest 194, typecheck, `test:db` 606, `test:billing` 90/90, `test:ai`, `npm audit` 0, build;
- E2E local e em ordenaapp.com.br, com os mesmos resultados nos dois: nav 180/180, ui 70/70, shift 30/30,
  print 27/27, orders 34/34, storefront 57/57, menu 38/38 e import 62/62. O wizard deu 29/29 no local e 30/30 em
  produção. Prévia do link 21/21.
12 lojas de QA e 12 contas `qa.dsd.*` foram removidas após backup fora do repositório, com 0 resíduos. A `morge`
ficou com os mesmos hashes do fim da Fase C (configurações, loja, produtos, 3 pedidos, 5 arquivos) e 0 escritas.
Backup do código anterior: `pre-fase-d-2e2a0c2.bundle`.

**10/12/2026 — Design System, Fase E (telas do proprietário, funcionários e entregadores) (commits `01db3eb` e `5e6e26d`, sem alteração no banco, RLS, planos ou impressão).**
Cozinha (`Kitchen.tsx`):
- corrigido: pedido na mesa (`dine_in`) aparecia como "retirada", porque tudo que não era entrega virava retirada. Agora
  mostra "No local", "Retirada" ou "Entrega", com ícone Lucide;
- o tempo de espera ("há X min") anda sozinho a cada 15 s, com o mesmo alerta de atraso da fila de Pedidos (borda
  âmbar/vermelha). O tempo real e a consulta a cada 30 s continuam;
- seções "A preparar", "Em preparo" e "Prontos" com contagem; botões de 44 px; carregamento, erro com "Tentar de novo"
  e fila vazia com orientação. A cozinha continua sem ver telefone ou endereço do cliente.
Entregador (`CourierPanel.tsx`):
- cartão mobile-first: endereço numa linha, "Abrir no mapa", telefone formatado `(41) 98888-7777` com ligação
  `tel:+55…` (novo `telHref`, com teste), e o que cobrar ("Já pago: não cobrar" ou "Cobrar R$ X · método", com o troco
  a levar);
- comandos principais de 48 px ("Peguei o pedido", "Entregue");
- "Não entregue" pede confirmação própria (foco inicial em "Voltar", Esc cancela) antes de registrar;
- "Recentes" em português (Atribuída, Em rota, Entregue, Não entregue, Cancelada), sem "failed" em inglês.
Entregas do dono (`Deliveries.tsx`), dois problemas que já existiam:
- o status da entrega nunca aparecia: a relação pedido→entrega é 1-para-1, o banco devolve um objeto e a tela lia
  `[0]`. Agora mostra, por exemplo, "Não entregue · Entregador QA" ("Falhou" virou "Não entregue");
- depois de um "Não entregue" a tela escondia o seletor e a loja não conseguia decidir. Agora aparece
  "Reatribuir entregador…", usando a mesma função de servidor de antes, que já permitia isso.
Telas do proprietário:
- carregamento e erro: várias telas ficavam com o spinner para sempre se a consulta falhasse. Agora há `PageSkeleton`
  (esqueleto com `role=status`) e `LoadError` ("Não foi possível carregar esta tela… Nada foi alterado." com "Tentar de
  novo"). Cobre Início, Cardápio, Combos, Promoções, Cupons, Clientes, CRM, Análises, Financeiro, Relatórios, Equipe,
  Configurações, Assinatura e Divulgação;
- telas vazias com ícone e orientação, com ação quando cabe (Combos, Cupons, Promoções, Financeiro, Estoque, Clientes,
  Entregas e entregadores);
- Início: as barras do gráfico de 7 dias ficavam sempre com 2 px, mesmo com vendas, por um erro de layout. Agora têm
  altura real. Sem vendas, o gráfico diz que ainda não há vendas, sem números inventados;
- cores trocadas pelos tokens de estado (success/warning/danger/info), raios `control/card/sheet`, `border-line` e
  `bg-ink`; setas ↑/↓ e ✓/✕ trocadas por ícones Lucide com rótulo acessível.
A fila de Pedidos e o Resumo do dia não mudaram.
Bundle principal 159,8 kB gzip (+0,4 kB).
E2E:
- novo `scripts/e2e-staff.mjs`, 49 verificações: papéis reais Cozinha e Entregador criados pelo dono, relógio do
  navegador avançado para conferir o tempo de espera, confirmações conferidas no servidor;
- novo `scripts/e2e-owner.mjs`: 16 telas do dono no iPhone e no desktop, loja vazia (53) e com dados (39). Uma falha
  de rede é simulada só no navegador, para conferir que "Tentar de novo" recupera a tela;
- `e2e-wizard` passou a esperar o total da retirada. No local, uma execução leu o total antes da troca de entrega para
  retirada (28/29); repetido, deu 29/29.
Testes:
- vitest 195 (+1 `telHref`), typecheck, `test:db` ALL OK, `test:billing` 90/90, `test:ai`, `npm audit` 0, build,
  `ui-mock/divulgacao` 21/21;
- E2E local: nav 180/180, ui 70/70, shift 32/32, print 32/32, orders 34/34, storefront 57/57, menu 38/38,
  import 62/62, wizard 29/29, staff 49/49, owner vazia 53/53 e com dados 39/39;
- E2E em ordenaapp.com.br (build `index-By1LaRPG.js`): os mesmos números, e o wizard 30/30. Prévia do link 21/21.
Limpeza: 16 lojas e 18 contas `qa.dse.*` removidas após backup fora do repositório, com 0 lojas e 0 contas de QA
restantes. A `morge` ficou com os mesmos hashes (configurações, loja, produtos, 3 pedidos, 5 arquivos) e 0 escritas.
Backup do código anterior: `pre-fase-e-735de70.bundle`.

**11/12/2026 — Design System, Fase F (cardápio público, checkout, acompanhamento, login e cadastro) (commit `7d46f3d`, sem alteração no banco, RLS, planos, impressão, WhatsApp ou frete).**
Campos de formulário (`ui.tsx`):
- antes os campos tinham 16 px só abaixo de 640 px de largura. No iPad (744 px ou mais) caíam para 14 px e o Safari dava
  zoom ao focar;
- agora qualquer tela de toque (`pointer: coarse`, celular e iPad) usa 16 px e altura de 44 px. Com mouse, nada muda.
Login, cadastro, recuperar e redefinir senha (`Auth.tsx`):
- cartão com os tokens (papel, `rounded-sheet`, `border-line`, `shadow-e1`) e avisos com o `Alert` do Design System. Os
  papéis continuam os mesmos: erro como `alert`, os demais como `status`;
- botão de mostrar/esconder a senha (ícone Lucide, `aria-pressed`, `aria-controls`). O nome do botão não contém
  "senha", porque `getByLabel('Senha')` (contrato de 14 usos nos E2E) e os leitores de tela precisam achar só o campo;
- e-mail sem maiúscula automática nem corretor no iPhone;
- botões principais, links do rodapé, "Esqueci minha senha" e o aceite dos termos com 44 px. Antes os botões tinham 36 px.
Cardápio público e checkout (`Storefront.tsx`):
- corrigido: uma falha de rede ao abrir o cardápio mostrava "Loja não encontrada ou indisponível". Agora mostra "Não foi
  possível abrir o cardápio" com "Tentar de novo", e o carrinho continua guardado;
- busca com o foco visível do sistema. Antes o contorno era removido e trocado por um anel cinza claro;
- compartilhar, limpar busca, quantidade no produto e no carrinho, remover e "Aplicar" cupom com 44 px;
- cores trocadas pelos tokens de estado, de mesmo valor (sucesso/perigo/aviso), e raios `sheet/card/control`.
Regras de negócio sem mudança: cotação no servidor, região de entrega obrigatória, pedido mínimo, cupom, troco,
WhatsApp depois do pedido gravado e impressão automática.
Acompanhamento do pedido (`OrderTracking.tsx`):
- corrigido: qualquer falha de rede, inclusive na atualização automática de um pedido já aberto, trocava a tela por
  "Pedido não encontrado". Agora:
  - na primeira carga aparece "Não foi possível abrir o pedido", com "Tentar de novo";
  - depois de carregado, o último estado fica na tela com o aviso "Sem conexão no momento", que some quando a conexão
    volta;
  - "não encontrado" só aparece para link inválido ou pedido que não existe;
- esqueleto de carregamento, etapas num cartão, etapa atual em laranja, ícone do tipo de pedido e horário da última
  conferência. A atualização pausa com a aba escondida e confere de novo ao voltar.
Cadastro da loja (`Onboarding.tsx`):
- ícones Lucide no lugar dos emojis dos tipos de estabelecimento. O emoji continua só na mensagem de boas-vindas do
  WhatsApp, que não mudou;
- seleção em laranja;
- falha ao carregar os planos mostra aviso com "Tentar de novo". Antes a lista ficava vazia sem explicação;
- falha na checagem do endereço não vira mais "Endereço indisponível". O servidor confere de novo ao criar a loja.
Novo `scripts/e2e-public.mjs`, 77 verificações em iPhone 13, iPad Mini e desktop. Cobre:
- 16 px em todos os campos de toque e 44 px nos alvos;
- foco visível pelo teclado;
- mostrar senha sem quebrar `getByLabel('Senha')`;
- login recusado como alerta;
- falhas 503 simuladas só no navegador, no cardápio e no acompanhamento;
- região de entrega ainda obrigatória e total calculado pelo servidor;
- etapa atualizada sozinha quando a loja confirma, com o relógio do navegador avançado.
O único pedido criado é cancelado no fim.
Bundle principal 159,9 kB gzip (+0,1 kB).
Testes:
- vitest 195, typecheck, `test:db` ALL OK, `test:billing` 90/90, `test:ai`, `npm audit` 0, build, `ui-mock/divulgacao` 21/21;
- E2E local: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 34/34, storefront 57/57,
  menu 38/38, import 62/62, wizard 29/29, staff 49/49, owner com dados 39/39, public 77/77;
- E2E em ordenaapp.com.br (build `index-DxjDJIrf.js`): os mesmos números, e o wizard 30/30. O `e2e-staff` deu 48/49 na
  primeira execução: o texto "Atribuída · Entregador QA" foi lido 1,5 s depois da reatribuição, antes de a lista
  recarregar (o servidor já tinha confirmado). O teste passou a esperar o texto e, repetido, deu 49/49. Prévia do
  link 21/21.
Limpeza: 14 lojas e 18 contas `qa.dsf.*` removidas após backup fora do repositório, com 0 lojas e 0 contas de QA
restantes. A `morge` ficou com os mesmos hashes (configurações, loja, produtos, 3 pedidos, 5 arquivos) e 0 escritas.
Backup do código anterior: `pre-fase-f-f347780.bundle`.

**11/12/2026 — Design System, Fase G (painel MASTER, varredura de acessibilidade e documentação): encerra a trilha base do ORDENA Design System (commits `e822707`, `1c8146b`, `41e1360`, sem alteração no banco, RLS, planos, impressão, WhatsApp ou frete).**
Painel MASTER (`src/pages/master/*`):
- todas as telas agora têm os quatro estados: carregando (esqueleto anunciado), erro com "Tentar de novo", vazio com
  orientação, e preenchido;
- corrigido: Indicadores mostrava texto vermelho solto, ou tela em branco, quando a consulta falhava. Parâmetros,
  Planos e o detalhe do estabelecimento ficavam carregando para sempre em caso de erro ou endereço inexistente. O
  detalhe agora mostra "Estabelecimento não encontrado" com o caminho de volta;
- gráfico "Receita por mês": barras proporcionais (antes a altura em % não tinha referência, o mesmo defeito
  corrigido na Fase E) e nome acessível com os valores. O uso da IA ganhou `Alert` e barra `progressbar`;
- Estabelecimentos e Auditoria:
  - busca com ícone e nome acessível;
  - "Mostrar estabelecimentos de teste" com 44 px;
  - cartões no celular e tabela no tablet e no desktop;
  - detalhes da auditoria com "Antes" e "Depois";
- revogar exceção e aprovar cobrança manualmente pedem o motivo num modal do Design System, no lugar do `prompt()` do
  navegador. As mesmas RPCs são chamadas com o mesmo motivo obrigatório;
- ✓/✕ trocados por ícones Lucide com texto para leitor de tela. Cores de estado e raios passam a usar tokens.
Peças comuns (`ui.tsx`):
- botões, botões só de ícone e caixas de seleção com 44 px em tela de toque (com mouse, nada muda);
- `Card` com `min-w-0`: corrigido um caso em que uma tabela larga dentro de grade alargava a página inteira no
  celular (achado no detalhe do estabelecimento);
- `Badge` com os tokens semânticos;
- fechar aviso e toast com 44 px no toque;
- placeholder em `stone-500`.
Varredura no app inteiro (16 arquivos, sem mudança de aparência):
- `emerald/red/amber` passam a `success/danger/warning`, mas só nos tons com token de mesmo valor;
- `rounded-lg/xl/2xl` passam a `control/card/sheet`;
- `border-stone-200` passa a `line`, e `bg/text-stone-900` passam a `ink`;
- textos em `stone-400` sobre branco passam a `stone-500`, para cumprir o contraste AA;
- nenhum emoji na interface e nenhum `outline-none` sem substituto.
Os tons sem token (por exemplo `amber-900`) ficaram como estão.
Documentação:
- `docs/DESIGN-SYSTEM.md` é a referência oficial: marca, tokens, componentes, regras de uso, acessibilidade, contratos
  dos E2E e checklist para telas novas;
- `docs/design-system/README.md` aponta para ela e para a auditoria da Fase A.
Novo `scripts/ui-mock/master.mjs`, 124 verificações em iPhone 13, iPad Mini e desktop:
- Supabase 100% simulado no navegador, sem acesso de administrador concedido a ninguém e sem chamadas ao projeto real;
- os dados fictícios existem só dentro do navegador de teste.
Bundle principal 160,0 kB gzip (+0,1 kB).
Testes:
- vitest 195, typecheck, `test:db` ALL OK, `test:billing` 90/90, `test:ai`, `npm audit` 0, build;
- `ui-mock/divulgacao` 21/21 e `ui-mock/master` 124/124, local e em produção;
- E2E local: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 34/34, storefront 57/57,
  menu 38/38, import 62/62, wizard 29/29, staff 49/49, owner com dados 39/39, public 77/77;
- E2E em ordenaapp.com.br (build `index-BWk_d988.js`): os mesmos números, com o wizard 30/30, todos na primeira
  execução. Prévia do link 21/21.
Limpeza:
- 14 lojas e 18 contas `qa.dsg.*` removidas após backup fora do repositório, com 0 lojas e 0 contas de QA restantes;
- a `morge` ficou com os mesmos hashes (configurações, loja, produtos, 3 pedidos, 5 arquivos) e 0 escritas.
Backup do código anterior: `pre-fase-g-ed5661f.bundle`.
Com a Fase G, a trilha base do Design System (Fases A a G) está concluída.

**11/12/2026 — Fase H.2 e H.3: Design System noturno e nova página inicial de descoberta (commits `0c1906c`, `e4162b8`, `ca40e19`).**
Banco: migração aditiva 0029 aplicada em produção:
- `public.list_public_stores()`: função `stable`, `security definer`, só os 13 campos de vitrine (sem telefone, e-mail, documento, endereço completo, dono, plano ou pedidos), apenas lojas ativas, publicadas, com cardápio digital e não de teste. Executável por `anon`; nenhuma tabela, coluna ou política RLS alterada;
- `para-lojistas` e `lojas` entram em `reserved_slugs`.
Site:
- `/` passa a ser a descoberta de lojas no tema noturno (hero, benefícios, lojas reais com categorias e busca, Como funciona, chamada para lojistas);
- a página de vendas com os planos foi para `/para-lojistas`, com link no topo e no rodapé da home; `/lojas` mostra a descoberta até a Fase H.4;
- `vercel.json` e `storeMeta` tratam as duas rotas como do app (não como loja).
Testes:
- `test:db` ALL OK (novo `95_public_store_directory.sql`: filtros, campos, suspensão e reativação pelo caminho oficial, endereços reservados, RLS inalterada, sem escrita);
- vitest 213, typecheck, `test:billing` 90/90, `test:ai`, `npm audit` 0;
- `ui-mock/home` 251/251 (iPhone 13, iPad Mini e desktop; vazio, 1 loja, várias e erro), `ui-mock/divulgacao` 21/21, `ui-mock/master` 124/124;
- E2E local e em ordenaapp.com.br (build `index-DOzBoKNK.js`): nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 34/34, storefront 57/57, menu 38/38, import 62/62, wizard 29/29 (30/30 em produção), staff 49/49, owner com dados 39/39, public 77/77. Prévia do link 23/23 (agora inclui `/para-lojistas` e `/lojas`);
- em produção, sem simulação: a home lista só a `morge`, sem erros de JS e sem escritas.
Limpeza: 14 lojas e 18 contas `qa.dsh.*` removidas após backup fora do repositório; 0 lojas e 0 contas de QA restantes; `morge` com os mesmos hashes (configurações, loja, produtos, 3 pedidos, 5 arquivos) e 0 escritas.
Backup do código anterior: `pre-fase-h-aacb1a7.bundle`.

**11/12/2026 — Fase H.4: categorias e lojas em `/lojas` (commit `27c8b86`, publicado em ordenaapp.com.br, build `index-D-AhFA3E.js`). Sem alteração no banco, RLS, planos, WhatsApp ou impressão.**
Site:
- `/lojas` (`src/pages/public/Stores.tsx`) no tema noturno: busca sem acento (nome, tipo, bairro, cidade), categorias reais com contagem exata, filtro de cidade só com mais de uma cidade real, filtros rápidos "Abertas agora", "Entrega" e "Retirada" com contagem que respeita os demais filtros, grupos "Abertas agora"/"Fechadas agora" (abertas sempre primeiro), filtros na URL;
- estados: carregando, erro com "Tentar de novo", vazio, 1 loja (cartão destacado), várias e filtro sem resultado com "Limpar filtros";
- cartões só com dados do cadastro: logotipo ou inicial, capa real quando existe, aberto/fechado (servidor), tempo estimado (só com entrega), entrega/retirada, bairro/cidade. Sem nota, avaliação ou distância;
- moldura comum da home e de `/lojas` em `src/components/discovery/shell.tsx`; o topo ganhou "Lojas", o rodapé "Todas as lojas" e a home "Ver todas";
- regras em `filterStores`, `cityOf` e `parseSegment` (`src/lib/discovery.ts`), com testes unitários.
Testes:
- vitest 216, typecheck, build;
- `ui-mock/stores` 382/382 (iPhone 13, iPad Mini e desktop; vazio, 1 loja, várias em 2 cidades, várias em 1 cidade, filtro sem resultado e erro), `ui-mock/home` 251/251, `ui-mock/divulgacao` 21/21 e `ui-mock/master` 124/124 local; `stores` e `home` também contra ordenaapp.com.br;
- E2E em produção: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 34/34, storefront 57/57, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, todos na primeira execução. Prévia do link 23/23;
- em produção, sem simulação: `/lojas` lista só a `morge` em iPhone, iPad e desktop, sem erros de JS, sem escritas e sem rolagem horizontal.
Limpeza: 7 lojas e 9 contas `qa.dsh.*` (só as de produção) removidas após backup fora do repositório; 0 lojas e 0 contas de QA restantes; `morge` com os mesmos hashes (configurações, loja, produtos, 3 pedidos, 5 arquivos) e 0 escritas. Observação: o backup de QA usa o nome `<slug>-<data>`, então os backups destas 7 lojas substituíram os de lojas de QA com o mesmo nome apagadas mais cedo no mesmo dia (eram só dados de teste).
Backup do código anterior: `pre-fase-h4-19dd46f.bundle`.

**11/12/2026 — Fase H.5 e nova página inicial publicadas (commits `00bdd4d`, `00a4712`, `a81f6d8`; build `index-DFZv6p7p.js` em ordenaapp.com.br) + 0031 (morge fora da listagem).**
Banco (migrações aditivas aplicadas em produção, impressão digital do esquema conferida antes e depois):
- 0030: reserva o endereço `pedidos` (só dados; funções, colunas, políticas, índices, gatilhos e RLS idênticos);
- 0031 (commit `06e0c7b`, pedido do proprietário): tabela `public.directory_hidden` (RLS ligada, sem acesso para anon/authenticated) e `list_public_stores()` ignorando as lojas dessa tabela. A `morge` entrou na tabela: sai de "Lojas no ORDENA" (`/` e `/lojas` mostram o vazio honesto "As primeiras lojas estão chegando"), mas continua no ar em `/morge`, recebendo pedidos normalmente. Nenhuma linha da morge foi alterada (mesmos hashes). Para voltar a listar: `delete from public.directory_hidden where tenant_id = '<id da loja>'`.
Site:
- Fase H.5: barra inferior Início · Lojas · Pedidos no celular e tablet (área segura do iPhone, alvos de 64 px, some com o teclado) e `/pedidos` ("Pedidos neste aparelho", só pedidos feitos neste aparelho, guardados no próprio navegador, com status real do servidor, estado vazio e aviso sem conexão);
- página inicial: a antiga página clara `/para-lojistas` foi incorporada à `/` (seção escura "Para lojistas" com os mesmos textos, os 4 benefícios e os planos reais do banco, Mensal/Anual e comparativo). Sem botão de demonstração e sem "Ver lojas" no topo: "Conhecer o ORDENA" vai direto a `/cadastro`, "Ver planos" rola até os planos. `/para-lojistas` redireciona para `/#para-lojistas`. Planos e preços não foram alterados (hash dos planos idêntico antes e depois: BASIC R$ 79,90, PRO R$ 149,90, MASTER R$ 249,90 por mês).
Testes:
- typecheck, vitest 221, `test:db` ALL OK (633 asserções, com 8 novas para a 0031: some da descoberta sem alterar a loja, cardápio em `/slug` continua, lojista e anônimo não leem nem mexem na tabela, RLS ligada);
- simulados locais: home 398/398, pedidos 407/407, lojas 382/382, divulgação 21/21, MASTER 124/124;
- E2E em ordenaapp.com.br: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 34/34, storefront 62/62, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, todos na primeira execução. Prévia do link 24/24 (agora inclui `/pedidos`);
- em produção, sem simulação: sem "Ver lojas"/demonstração, os 2 "Conhecer o ORDENA" apontam para `/cadastro`, planos reais exibidos, `/para-lojistas` cai na seção, sem rolagem horizontal, sem erros de JS e sem escritas (iPhone e desktop). Depois da 0031: `/` e `/lojas` sem a morge, `/morge` abre normalmente.
Limpeza: 7 lojas e 9 contas `qa.dsh.*` removidas após backup fora do repositório (pastas `<slug>-20261211-1558/1559`); 0 lojas e 0 contas de QA restantes; `morge` com os mesmos hashes (configurações, loja, produtos, 3 pedidos, 5 arquivos) e 0 escritas.
Backup do código anterior: `pre-fase-h5-ec3a554.bundle` (e `fase-h-wip-a81f6d8.bundle`).

**11/12/2026 — Inicial sem a lista "Lojas no ORDENA" + 0032 (commit `9f30bff`, build `index-DyuFGhd4.js`).**
- Pedido do proprietário: a seção "Lojas no ORDENA" saiu da página inicial. A inicial ficou com topo, Como funciona e a seção do lojista com os planos; ela não consulta mais as lojas. A descoberta continua em `/lojas` (aba "Lojas" da barra inferior e do topo).
- Achado do proprietário: durante a bateria E2E as lojas de QA criadas pelo cadastro real (assistente, cardápio e importação, que não nascem marcadas como teste) apareceram na lista pública até a limpeza. Correção 0032 (aplicada em produção): `list_public_stores()` ignora slugs `qa-`, o prefixo obrigatório de todas as lojas de QA. Só a função mudou; nenhuma tabela, dado ou RLS.
- Testes: `test:db` ALL OK (637, com 4 novas: loja `qa-` publicada pelo cadastro real não aparece e segue no próprio link), vitest 221, simulados home 172/172, lojas 388/388, pedidos 407/407, divulgação 21/21, MASTER 124/124. Em produção: inicial sem a seção e sem consultar lojas, planos reais, os 2 "Conhecer o ORDENA" em `/cadastro`, sem erros, escritas ou rolagem lateral; `/lojas` com o vazio honesto; prévia do link 24/24.
- 0 lojas e 0 contas de QA; `morge` e planos com os mesmos hashes. Backup do código anterior: `pre-home-sem-lojas-f0cac35.bundle`.

**11/12/2026 — Concordância nos planos (commit `1acb546`, build `index-dbWD4KiZ.js`).** Na seção de planos da inicial, o limite ilimitado agora concorda com o recurso: "Categorias ilimitadas" (antes "ilimitados"); produtos, funcionários e entregadores seguem "ilimitados". Só texto do site (`unlimitedLabel` em `src/lib/plans.ts`, com teste unitário); nomes, limites e preços continuam vindo do banco, sem alteração. Testes: vitest 222, simulado da home 178/178; em produção o card MASTER mostra "Categorias ilimitadas", preços R$ 79,90 / 149,90 / 249,90, sem erros nem escritas. Banco, RLS, planos (hash idêntico), impressão, WhatsApp e `morge` (mesmos hashes) intactos; 0 QA. Backup: `pre-concordancia-c2e3327.bundle`.

**11/12/2026 — "Pedir de novo" e "Suas lojas" (commits `d1f7556`, `030e9bd`; publicado em ordenaapp.com.br, build `index-BG8f6zAC.js`). Só site e armazenamento local do navegador: sem alteração no banco, RLS, planos, impressão ou WhatsApp.**
- Itens do pedido guardados só no aparelho no envio (sem nome, telefone ou endereço); leitura sempre limpa (`sanitizeLines`): campos inválidos, ids que não são uuid, quantidades/preços absurdos, opções repetidas ou texto grande são descartados.
- "Pedir de novo" (em `/pedidos` e na inicial) remonta o carrinho só com o que ainda existe no cardápio atual, com o preço de hoje, e avisa o que saiu, esgotou, mudou de opção ou de preço. Soma ao carrinho, nunca apaga; o endereço perde o `?repetir` para não repetir ao recarregar. Token de outra loja ou desconhecido: aviso honesto, nada é montado.
- Inicial: "Suas lojas" (até 6) só com o histórico deste aparelho, sem consultar o servidor; invisível para quem nunca pediu.
- Testes: vitest 233 (11 novos em `reorder.test.ts`), typecheck; simulado novo `ui-mock/reorder` 129/129 (iPhone, Android 320 px, desktop: mudanças de preço, item removido, esgotado, opção obrigatória/opcional, dados adulterados com script injetado, token de outra loja, carrinho já cheio, loja fechada, aparelho sem histórico); home 178/178, pedidos 407/407, lojas 388/388, divulgação 21/21, MASTER 124/124. E2E real `storefront` 71/71 em loja de QA (9 novos: itens salvos sem dado pessoal, "Suas lojas", resumo com os 3 itens e cotação do servidor igual ao pedido original, R$ 167,10).
- Limpeza: 1 loja e 1 conta de QA removidas após backup (`qa-vitrine-dshxl-20261211-2341`); 0 QA; `morge` e planos com os mesmos hashes.

Publicação de "Pedir de novo" e "Suas lojas": backup `pre-reorder-c86c0e8.bundle`; E2E em ordenaapp.com.br: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 34/34, storefront 71/71 (com o "Pedir de novo" real), menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, todos na primeira execução; prévia do link 24/24. Durante a bateria, lojas de QA criadas pelo cadastro real (sem marca de teste) existiam e a lista pública continuou vazia (0032 confirmada em produção). Limpeza: 7 lojas e 9 contas `qa.dsh.*` removidas após backup (`<slug>-20261211-2358/2359`); 0 QA; `morge` (configurações, loja, produtos, 3 pedidos, 5 arquivos) e planos com os mesmos hashes; banco sem migração nova (32).

**12/12/2026 — Painel: alerta insistente de pedido novo e destaque de atrasados (commit `caac2f8`; publicado em ordenaapp.com.br, build `index-CabXEUHm.js`). Só site: sem alteração no banco, RLS, planos, impressão automática ou WhatsApp.**
- Pedido novo = pendente, feito pela vitrine e ainda não aberto **neste aparelho** (lista local `ordena:pedidos-vistos:<loja>`, até 300 ids saneados). Enquanto houver algum, o painel toca dois bipes (Web Audio, sem arquivo externo) na chegada e repete a cada 20 s; para ao abrir o pedido, ao clicar "Marcar como vistos" ou quando ele sai de "pendente" (confirmado em outro aparelho, cancelado). Pedido lançado no balcão não alerta. Aviso no topo ("N pedidos novos ainda não abertos", "Ver novos", "Marcar como vistos"), selo "novo" no cartão e título da aba "(N) Novo(s) pedido(s) · ORDENA"; sem novos, o título volta a "(N) Pedidos · ORDENA". Botão de som por aparelho (ligado por padrão). Se o navegador bloquear o som, o aviso pede "Ativar som" (qualquer toque na página já libera). Limite honesto: com a aba em segundo plano por muito tempo o navegador pode espaçar as repetições.
- Atrasado = horário do pedido + tempo estimado configurado (região de entrega, se tiver; senão o tempo da loja em Configurações). Passou disso, o cartão fica vermelho com "atrasado N min", sobe para o topo da etapa (o mais atrasado primeiro; os demais seguem a ordem de chegada), o cabeçalho conta "N atrasados" e a janela mostra "Previsto até HH:MM (tempo estimado de N min da loja/região)". Entre 80% e 100% da estimativa: âmbar. Pendente mantém o aviso de confirmação rápida (5/10 min). Sem tempo configurado (0), nada é inventado: valem as regras anteriores.
- Testes: vitest 244 (novos em `orderQueue.test.ts` e `newOrderAlert.test.ts`), typecheck, `test:db` ALL OK (637); E2E local contra o Supabase real: orders 48/48 (14 novas: título, aviso, repetição do som, para ao abrir, persiste ao recarregar, chegada em tempo real, "Marcar como vistos", atrasado com estimativa de teste de 1 min na loja de QA), nav 180/180, ui 70/70, shift 32/32, print 32/32, staff 49/49, owner 39/39. Achado corrigido: o primeiro toque liberava o som e mudava o aviso no meio da rolagem suave dos atalhos (cancelava a rolagem no celular).
- Limpeza: 3 lojas e 5 contas de QA removidas após backup; 0 QA; `morge` e planos com os mesmos hashes; 32 migrações.

Publicação do alerta de pedido novo e dos atrasados: backup `pre-alerta-ea84bb3.bundle` (fora do repositório); main avançado por fast-forward para `caac2f8`. E2E em ordenaapp.com.br, todas verdes na primeira execução: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 48/48, storefront 71/71, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77; prévia do link 24/24. Limpeza: 7 lojas e 9 contas de QA removidas após backup (`*-20261212-0038/0039`); 0 QA. `morge` (configurações, loja, produtos, 3 pedidos, 5 arquivos, oculta da lista pública) e planos com os mesmos hashes; 32 migrações; morge-check: cardápio visível, nada em preparação, 0 escritas.

**12/12/2026 — "Pausar a loja agora" e "Esgotado hoje" (commits `e224d3f`, `bb93688`; publicado em ordenaapp.com.br, build `index-yFwwKGEF.js`).**
- Banco — migração 0033 (`20261212010000_ordena_0033_pause_sold_out.sql`), estritamente aditiva e já aplicada no Supabase (necessária para validar em lojas de QA; sem efeito enquanto ninguém usa): 3 colunas nulas e sem padrão (`tenant_settings.paused_until`, `products.sold_out_until`, `combos.sold_out_until`), `private.is_paused` e duas funções do painel: `set_store_pause(loja, minutos)` (null = até retomar, 0 = retomar, 1–720 min; dono, gerente e atendente — `settings.edit` ou `orders.confirm`) e `set_sold_out_today(loja, produto|combo, sim/não)` (vale até a meia-noite no fuso da loja e volta sozinho; dono, gerente e cozinha — `products.edit` ou `kitchen.update`). Funções existentes receberam só uma checagem a mais, aplicada como patch sobre a definição em uso (falha se o trecho não existir): `is_open` devolve fechada durante a pausa antes de qualquer outra regra (vence até o "forçar aberta"; nunca abre fora do horário; pausa vencida volta à regra de horário), `storefront_payload` informa `paused`/`paused_until` e marca `sold_out_today` (e `out_of_stock`) nos itens, `price_order` recusa item esgotado hoje (vitrine, cotação e balcão) e `place_order` explica que a loja pausou. Pedido do balcão não é bloqueado pela pausa. Nenhuma tabela, índice, gatilho ou política de RLS mudou: impressões digitais antes/depois — políticas 98, índices 144, gatilhos 70, RLS em 47 tabelas com os mesmos hashes; funções 163 → 166, colunas 472 → 475. Rollback das 4 funções alteradas em `ordena-backups/pre-0033-functions-rollback.sql`.
- Painel: em Pedidos, botão "Pausar pedidos" (15 min, 30 min, 1 hora ou até retomar) e aviso fixo "Loja pausada até HH:MM / até você retomar" com "Retomar agora"; o aviso acompanha o fim da pausa sem recarregar. No Cardápio e em Combos, botão "Esgotou" por item ativo, que vira "Esgotado hoje" (pressionado) e desfaz no mesmo toque. Cozinha sem acesso ao Cardápio continua sem o botão (só no banco tem permissão).
- Vitrine: selo "Pausada agora" e aviso "A loja pausou os pedidos por alguns instantes e volta a receber às HH:MM" (sem horário quando a pausa não tem prazo); adicionar e enviar bloqueados com o mesmo aviso. Itens esgotados hoje aparecem com "Esgotado hoje" e não podem ser escolhidos (combos inclusive). "Pedir de novo" tira o item esgotado hoje do carrinho com "X está esgotado hoje" e, na pausa, avisa que os itens ficam no carrinho para quando a loja voltar; o servidor recusa de qualquer forma.
- Testes: `test:db` ALL OK (683; 46 novas em `96_pause_sold_out.sql`: aditividade, permissões por papel, pausa com e sem prazo, vence o "forçar aberta", nunca abre fora do horário, vencimento, balcão, esgotado de produto e combo, meia-noite local, tentativa em outra loja, outras lojas intactas, grants e RLS); vitest 250 (novos `availability.test.ts` e casos no `reorder.test.ts`); typecheck; simulados reorder 129/129, pedidos 407/407, lojas 388/388, home 178/178; novo E2E `scripts/e2e-pause.mjs` 32/32 contra o Supabase real (painel, vitrine, servidor, "Pedir de novo", celular). Bateria local das 13 suítes contra o Supabase real: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 48/48, storefront 71/71, menu 38/38, import 62/62, wizard 29/29 (a verificação da prévia do link só roda em produção), staff 49/49, owner com dados 39/39, public 77/77.
- Limpeza: 8 lojas e 10 contas de QA removidas após backup (`*-20261212-0107`); 0 QA; nenhuma loja pausada e nenhum item marcado. `morge` com os mesmos dados (hashes iguais desconsiderando só as colunas novas, que estão nulas), oculta da lista pública, morge-check sem escritas; planos com o mesmo hash; 33 migrações.

Publicação de "Pausar a loja agora" e "Esgotado hoje": backup `pre-pausa-cd26a9c.bundle` (fora do repositório); main avançado por fast-forward para `bb93688` (migração 0033 já estava aplicada). E2E em ordenaapp.com.br, 14 suítes verdes na primeira execução: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 48/48, storefront 71/71, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, pausa/esgotado 32/32; prévia do link 24/24. Limpeza: 8 lojas e 10 contas de QA removidas após backup (`*-20261212-0122/0123`); 0 QA; nenhuma loja pausada e nenhum item marcado. `morge` (configurações, loja, produtos, 3 pedidos, 5 arquivos; colunas novas nulas) e planos com os mesmos hashes; oculta da lista pública; morge-check sem escritas; 33 migrações.

**13/12/2026 — Garçom Mesa, etapa 1: banco (migração 0034; ramo `fase-h-wip`, tela ainda não feita).**
- Modelo: a comanda (`table_sessions`) só agrupa pedidos normais. Cada rodada é um pedido `dine_in`/`manual` calculado por `private.price_order` e confirmado ao ser lançado; segue cozinha, impressão, estoque e financeiro sem mudança. Sem telefone e sem criar cliente fictício (`customer_name` = nome da mesa, `payment_method` = `tab` até fechar a conta).
- Novo, só aditivo: tabelas `dining_tables` e `table_sessions` (RLS ligada; uma comanda aberta por mesa; sem apagar mesa, só desativar; comandas só mudam por função), coluna nula `orders.table_session_id`, `table_sessions` no realtime, chave `table_label` em `kitchen_queue`.
- Funções: `table_board`, `table_session_detail`, `open_table` (devolve a comanda se já aberta), `add_table_round`, `transfer_table`, `close_table` (bloqueia com rodada em preparo; prontas viram entregues; pagas pela regra existente; comanda vazia vira cancelada). Visitante sem acesso; outra loja recebe "não encontrada".
- Permissões em `order_management` (planos intactos): `tables.view`, `tables.create` (gerente e atendente) e `tables.manage` (gerente; dono tem tudo). Papéis gerente/atendente das lojas existentes receberam as novas permissões, exceto a `morge` (sem alteração). Sem papel-base novo; PRO/MASTER podem criar papel personalizado "Garçom".
- Pausa da loja vale só para a vitrine: rodadas de mesa seguem com a loja pausada; item esgotado hoje e estoque continuam bloqueando.
- Testes: `test:db` ALL OK (746; 63 novas em `97_table_service.sql`). Vitest 250/250, typecheck ok.
- Produção: 0034 aplicada (34 migrações); políticas, índices e gatilhos existentes com o mesmo hash; +8 funções, +18 colunas, +4 políticas, RLS 49. `morge`: permissões, configurações, loja, produtos, 3 pedidos, 5 arquivos com os mesmos hashes, 0 mesas; morge-check sem escritas. Planos e recursos iguais. Rollback em `ordena-backups/pre-0034-rollback.sql`.

**13/12/2026 — Garçom Mesa, etapa 2: tela `/app/:slug/mesas` e regras da migração 0035 (commits `689d2f6` e seguinte; ramo `fase-h-wip`, ainda não publicado no main).**
- Banco: migração 0035 (`20261213020000_ordena_0035_table_service_rules.sql`), já aplicada.
  - Pedido mínimo dispensado só nas rodadas de mesa: `private.price_order` ganhou uma sobrecarga privada de 7 argumentos (sem acesso de cliente); a de 6 argumentos chama com `false`, então vitrine, cotação e balcão seguem iguais.
  - `place_order` (vitrine pública) recusa tudo que não for entrega ou retirada: "Pelo site, a loja recebe pedidos para entrega ou retirada".
  - Nova `table_menu(loja)`: o cardápio do lançamento, para quem tem `tables.create`; funciona com a loja em preparação ou pausada.
  - `table_board` mantém no quadro a mesa desativada que ainda tem comanda aberta, e `table_session_detail` passou a devolver as formas de pagamento da loja.
  - Rollback em `ordena-backups/pre-0035-rollback.sql`.
- Tela Mesas (Operação, logo após Pedidos; `tables.view` + recurso `order_management`):
  - quadro do salão com livre/ocupada, tempo aberto, rodadas, total do servidor e "Pronta para servir", atualizado em tempo real e a cada 20 s;
  - "Abrir mesa", com número de pessoas opcional;
  - comanda com as rodadas, "Marcar como servida", "Trocar de mesa" e "Fechar conta" (Pix, dinheiro…; bloqueado com rodada na cozinha). A comanda vazia vira "Liberar mesa", sem cobrança;
  - lançamento pelo celular: busca, categorias, um toque por item, opções obrigatórias na mesma janela, observação da rodada e "Enviar para a cozinha · N itens · R$";
  - "Gerenciar mesas": cadastro rápido (Mesa 1…N), nova mesa, renomear, desativar e reativar; nome repetido recusado.
- Ajustes em telas existentes: a cozinha mostra o nome da mesa; Pedidos mostra "lançado na mesa" e o pagamento "Na conta da mesa" (também em Relatórios e no cupom). As listas de escolha de pagamento não oferecem "tab".
- Testes:
  - `test:db` ALL OK (770; 24 novas em `98_table_service_rules.sql`);
  - vitest 261/261 (novos `tables.test.ts` e helpers da vitrine); typecheck;
  - novo E2E `scripts/e2e-tables.mjs`, 52 verificações contra o Supabase real (dono no computador, atendente no iPhone 13).
- Bateria das 15 suítes, local (preview contra o Supabase real): nav 180, ui 70, owner vazia 53, shift 32, print 32, orders 48, storefront 71, menu 38, import 62, wizard 29, staff 49, owner com dados 39, public 77, pausa 32, mesas 52, todas sem falha.
  - Na 1ª execução, storefront e public pararam porque a vitrine de QA não tinha sido preparada (passo de QA esquecido) e staff falhou 2 verificações por ler a tela antes de a lista de entregadores carregar. Repetidas, passaram.
- Bateria das 15 suítes na prévia Vercel do ramo (`ordena-git-fase-h-wip-mj-sites.vercel.app`, build de `689d2f6`, acesso por link de compartilhamento temporário da Vercel): nav 180, ui 70, owner vazia 53, shift 32, print 32, orders 48, storefront 71, menu 38, import 62, wizard 30 (com a prévia do link de loja em preparação), staff 49, owner com dados 39, public 77, pausa 32, mesas 52; prévia do link 24/24.
  - Na 1ª execução, a barra de comentários que a Vercel injeta só nas prévias (`vercel.live`, bloqueada pela rede do ambiente de testes) contou como erro de JS em 3 suítes, e o `fetch` do wizard não passou pelo proxy. Com esse script respondido vazio só no teste, as 4 suítes foram repetidas e passaram. Não existe em produção.
- Limpeza: 18 lojas e 24 contas `qa.dsh.*` removidas após backup (`*-20261212-02*`); 0 QA, 0 mesas e 0 comandas no banco.
- `morge`: configurações, loja, produtos, 3 pedidos, 5 arquivos, permissões (`949c6787…`) com os mesmos hashes; 0 mesas, sem pausa, oculta da lista pública; morge-check sem escritas.
- Planos, entitlements e os 20 recursos iguais; 35 migrações. `morgr` com 58 permissões e 0 mesas.
- Achado sem ação: 1970 registros antigos de auditoria (5 a 7/12) de 15 lojas removidas em ciclos anteriores continuam sem loja. Não são deste ciclo e não foram apagados.

Publicação do Garçom Mesa (etapas 1 e 2):
- Main: backup `pre-mesas-8d43d16.bundle` (fora do repositório); main avançado por fast-forward de `8d43d16` para `c4394f6`. As migrações 0034 e 0035 já estavam aplicadas.
- Produção: build `index-7gKZOwq8.js` (o mesmo validado na prévia), com a tela Mesas.
- E2E em ordenaapp.com.br: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 48/48, storefront 71/71, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, pausa/esgotado 32/32, mesas 52/52; prévia do link 24/24.
  - O staff falhou 2 verificações na 1ª execução, a mesma corrida já vista no local: o teste lia a tela de Entregas antes de a segunda consulta (nome e telefone do entregador) responder. A tela não muda desde a Fase E.
  - Ajuste só no teste (`e2e-staff.mjs` espera a lista de entregadores carregar, com as mesmas verificações). Repetido em produção: 49/49.
- Limpeza: 9 lojas e 12 contas de QA removidas após backup (`*-20261212-16*`); 0 QA, 0 mesas e 0 comandas.
- `morge`: configurações, loja, produtos (nenhum esgotado), 3 pedidos, 5 arquivos e permissões com os mesmos hashes; sem pausa, oculta da lista pública; morge-check sem escritas.
- Planos, entitlements e os 20 recursos iguais; 35 migrações.

Despacho de Entregas em Lote + Código no Talão, etapa 1 (banco, migração 0036):
- Decisões aprovadas:
  - a loja monta e ordena a saída no painel;
  - só entram pedidos de entrega no estado Pronto;
  - o entregador confere cada pacote pelo código do talão e confirma a saída;
  - o código é o número do pedido mais um dígito verificador (Luhn, ex.: `1234-4`);
  - sem GPS nem distância: a ordem das paradas é a da loja.
- Migração `20261213030000_ordena_0036_delivery_runs.sql`, só aditiva:
  - tabela `delivery_runs` com RLS (só leitura direta: `deliveries.view` ou o próprio entregador) e realtime;
  - 3 colunas novas e nulas em `deliveries`: `run_id`, `run_position`, `checked_at`;
  - funções da loja (`deliveries.manage`): `create_delivery_run`, `delivery_run_add`, `delivery_run_remove`, `delivery_run_reorder`, `cancel_delivery_run`;
  - funções do entregador (`deliveries.update_own`): `courier_my_runs`, `courier_check_code`, `dispatch_delivery_run`;
  - código do talão em funções privadas (`dispatch_code`, `parse_dispatch_code`).
- O que não muda:
  - nenhuma permissão nova, nenhum papel ou plano alterado;
  - nenhuma função, política, índice ou gatilho existente alterado;
  - a saída reaproveita `assign_delivery` e `courier_update_delivery`, então status do pedido, histórico e acompanhamento seguem as regras atuais.
- Regras garantidas no banco:
  - a saída exige entregador com login;
  - máximo de 20 paradas;
  - uma saída em montagem e uma na rua por entregador;
  - a confirmação é tudo ou nada e falha se faltar conferir algum pacote ou se algum pedido mudou;
  - parada de saída em montagem não sai pelo "Peguei o pedido" avulso;
  - reatribuir pelo seletor de sempre tira a entrega da saída;
  - a saída na rua se encerra sozinha quando nenhuma parada segue pendente.
- Testes: `test:db` ALL OK (849; 79 novas em `99_delivery_runs.sql`):
  - vetores Luhn, troca de dígitos vizinhos e 1..99999;
  - permissões por papel e isolamento entre lojas;
  - fluxo individual intacto.
- Produção:
  - 0036 aplicada (36 migrações);
  - políticas, índices, gatilhos e funções pré-existentes com os mesmos hashes de antes;
  - as 4 funções de entrega existentes iguais (`cc419ee2…`);
  - `delivery_runs` com RLS e no realtime;
  - 0 saídas, 0 entregas, 0 entregadores (não há dados reais tocados).
- `morge`: configurações, loja, produtos, 3 pedidos (`3c437f8e…`), 5 arquivos e permissões (`949c6787…`) iguais. Planos, entitlements e os 20 recursos iguais.
- Rollback testado localmente em `ordena-backups/pre-0036-rollback.sql`, fora do repositório; recusa rodar com saída na rua.
- Próxima etapa (não iniciada): gerador de QR próprio com testes unitários, código só no talão de entrega, telas de saída em Entregas e no painel do entregador, folha da saída e E2E `e2e-dispatch.mjs`.

Despacho de Entregas em Lote + Código no Talão, etapa 2 (site; sem migração nova):
- QR próprio, sem dependência externa: `src/lib/qr.ts` (modo byte UTF-8, correção nível M, versões 1 a 40, escolha de máscara por penalidade) e SVG gerado pelo app.
  - Testes unitários (`qr.test.ts`):
    - tabelas do padrão, BCH de formato e versão, exemplo Reed-Solomon do padrão;
    - 12 matrizes idênticas às de outra implementação (python-qrcode, versões 1 a 26);
    - leitura de volta por um leitor próprio do teste (formato, máscara, blocos, síndromes zero, texto) em 14 textos até a versão 40;
    - um módulo trocado é detectado.
  - Na validação, os QRs impressos nos talões do E2E (local e prévia) foram lidos pelo OpenCV e devolveram exatamente o link de conferência.
- Código do talão: `src/lib/dispatchCode.ts`, mesmo cálculo Luhn do banco.
  - Testes (`dispatch.test.ts`):
    - mesmos vetores do banco;
    - aceita hífen, `#` e espaços;
    - ida e volta de 1 a 99.999;
    - troca de dígitos vizinhos recusada, exceto o par 09/90, limite conhecido do Luhn.
- Talão (`ticket.ts`): bloco "CÓDIGO DA SAÍDA" com código grande e QR só no talão de entrega (26 mm em 80 mm, 22 mm em 58 mm, 30 mm em A4). Retirada, balcão e mesa saem como antes. O QR leva `/app/<loja>/minhas-entregas?conferir=<código>`.
- Entregas (loja), componente `DeliveryRuns`:
  - "Prontos para sair": só entregas no estado Pronto fora de saída ativa, com o código de cada uma;
  - montar a saída escolhendo o entregador; só aparecem entregadores com login, e sem nenhum com login a tela explica e indica a atribuição um a um;
  - "Adicionar à saída de <nome>", setas Subir/Descer, "Tirar da saída", "Desfazer saída" com confirmação própria e "x de y conferidos" em tempo real;
  - "Imprimir folha da saída": paradas na ordem da loja com código, cliente, telefone, endereço, referência, o que cobrar, troco a levar e totais. A folha busca a saída no servidor no clique;
  - depois da saída, "Avisar" (wa.me) por cliente: "Você é a próxima parada" ou "Você é a 2ª parada de 3 da rota", sem horário previsto. Nada é enviado automaticamente;
  - a lista individual de sempre continua, com o selo "Saída · parada N".
- Minhas entregas (entregador):
  - quadro "Saída para conferir" com o campo "Código do talão" e as paradas conferidas;
  - "Confirmar saída · N pacotes" só com tudo conferido ("Faltam N para conferir");
  - o link do QR confere na hora e limpa o endereço;
  - código inválido e pacote fora da saída são respondidos na tela, sem ida ao servidor, com o mesmo texto do banco;
  - depois da saída, cards na ordem da loja com "Parada X de Y";
  - entrega individual segue com "Peguei o pedido";
  - o mapa continua por endereço digitado (sem GPS).
- Login: o redirecionamento guarda também a busca do endereço (ex.: `?conferir=`), para o QR lido com o celular deslogado voltar à conferência depois de entrar.
- Achado sem ação no banco: recusas "não encontrado" (P0002) voltam como HTTP 500 pelo PostgREST. Já era assim nas funções antigas (ex.: `courier_update_delivery`). Para o caso frequente no balcão, a tela valida antes.
- Testes:
  - vitest 313/313 (52 novos); typecheck;
  - novo E2E `scripts/e2e-dispatch.mjs`, 55 verificações contra o Supabase real: dono no computador, entregador no iPhone 13, QR deslogado passando pelo login, wa.me, folha, encerramento automático e isolamento.
- Bateria das 16 suítes, local (preview contra o Supabase real): nav 180, ui 70, owner vazia 53, shift 32, print 32, orders 48, storefront 71, menu 38, import 62, wizard 29, staff 49, owner com dados 39, public 77, pausa 32, mesas 52, saídas 55, todas sem falha.
  - Durante o desenvolvimento, repetições seguidas do E2E de saídas esbarraram no limite anti-abuso da vitrine ("Muitos pedidos em sequência"). É a proteção do app, não uma falha.
- Bateria das 16 suítes na prévia Vercel do ramo (`ordena-git-fase-h-wip-mj-sites.vercel.app`, build de `a98df7c`, o mesmo `index-C3kqEENF.js` do local): nav 180, ui 70, owner vazia 53, shift 32, print 32, orders 48, storefront 71, menu 38, import 62, wizard 30, staff 49, owner com dados 39, public 77, pausa 32, mesas 52, saídas 55; prévia do link 24/24.
  - Na 1ª execução, saídas ficou em 54/55: o teste lia o seletor de entregadores antes de a segunda consulta responder, a mesma corrida já vista no e2e-staff.
  - Ajuste só no teste (espera a opção carregar, mesma verificação). Repetida na prévia: 55/55.
- Limpeza: 20 lojas e 28 contas `qa.dsh.*` removidas após backup (`*-20261212-172*`). Ficaram 0 QA, 0 saídas, 0 entregas, 0 entregadores, 0 mesas e 0 comandas. Arquivos locais com senhas de QA e o cookie da prévia apagados.
- `morge`: configurações, loja, produtos (nenhum esgotado), 3 pedidos (`3c437f8e…`), 5 arquivos e permissões (`949c6787…`) com os mesmos hashes; sem pausa, oculta da lista pública; morge-check sem escritas.
- Planos (`32646ca6…`), entitlements (`bafbfa97…`) e os 20 recursos iguais; `morgr` com 58 permissões; 36 migrações. Main não alterado (`2a17084`).
- Os 1970 registros antigos de auditoria sem loja continuam como estavam (achado de ciclos anteriores).

Publicação do Despacho de Entregas em Lote (etapas 1 e 2):
- Main: backup `pre-despacho-2a17084.bundle` (fora do repositório); main avançado por fast-forward de `2a17084` para `946231e`. A migração 0036 já estava aplicada; nenhuma migração nova.
- Produção: implantação `dpl_6VH1gjkALbmUUQkfW5C2LDBHbpAU` pronta; ordenaapp.com.br serve o build `index-C3kqEENF.js`, o mesmo validado no local e na prévia.
- E2E em ordenaapp.com.br, todas na 1ª execução, sem falha: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 48/48, storefront 71/71, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, pausa/esgotado 32/32, mesas 52/52, saídas 55/55; prévia do link 24/24.
  - O QR impresso no talão em produção foi lido pelo OpenCV e devolveu exatamente o link de conferência (`https://ordenaapp.com.br/app/<loja>/minhas-entregas?conferir=1-8`).
- Limpeza: 10 lojas e 14 contas `qa.dsh.*` removidas após backup (`*-20261212-181*`). Ficaram 0 QA, 0 saídas, 0 entregas, 0 entregadores, 0 mesas e 0 comandas. Arquivos locais com senhas de QA apagados.
- `morge`: configurações, loja, produtos (nenhum esgotado), 3 pedidos (`3c437f8e…`), 5 arquivos e permissões (`949c6787…`) com os mesmos hashes; sem pausa, oculta da lista pública; morge-check sem escritas.
- Planos (`32646ca6…`), entitlements (`bafbfa97…`) e os 20 recursos iguais; `morgr` com 58 permissões; 36 migrações.
- Os 1970 registros antigos de auditoria sem loja continuam como estavam.

Despacho em Lote — especificação oficial registrada (12/12/2026; só documentação):
- Especificação completa registrada em `docs/DESPACHO_EM_LOTE.md` (parte A) e no roadmap do `PROJECT_PLAN.md`; seções em ARCHITECTURE, DATABASE_SCHEMA, SECURITY, INTEGRATIONS e DEPLOYMENT.
- Comparação seção a seção com a 0036 e a Etapa 2 (parte B). Lacunas reais:
  - identificador público do lote, quem despachou, eventos do lote;
  - "parcialmente concluído" (hoje a saída encerra mesmo com parada não entregue) e resolução de pendências;
  - motivos de ocorrência por parada;
  - Central de Despacho como página, com filtros, entregadores livres/ocupados, troca de entregador e lotes concluídos;
  - despacho pela loja com registro do responsável;
  - seção "Minhas rotas"; Waze e Copiar endereço;
  - registro de avisos; histórico e indicadores;
  - leitor de QR embutido e PIN (a decidir).
- Decisões pendentes e etapas 3 a 7 propostas (parte C). Nenhum código, banco ou dado alterado; morge intocada.

Despacho em Lote, etapa 3 (banco, migração 0037; só local, não aplicada em produção):
- Decisões aprovadas aplicadas:
  - nomes `delivery_runs`/`deliveries` mantidos;
  - despacho pela loja (só com a conferência concluída) ou pelo entregador, sempre com quem despachou;
  - 4 motivos de ocorrência, estado parcialmente concluído e resolução (nova tentativa, voltar para a loja, cancelar);
  - sem PIN e sem leitor embutido;
  - capacidade por loja com o padrão de hoje.
- Migração `20261214010000_ordena_0037_dispatch_batches.sql`, aditiva:
  - `delivery_runs`: `seq` e `code` (LOTE-0001 por loja, gerado no banco; LOTE-10000 sem cortar), `dispatched_by`, `dispatch_channel` (`store`/`courier`), `updated_at`; estado novo `partial`;
  - `deliveries`: `occurrence` (`customer_absent`, `wrong_address`, `refused`, `delivery_problem`) e `occurrence_at`;
  - tabela `delivery_run_events` (histórico: montagem, troca de entregador, conferência, despacho com a foto das paradas, desfecho de cada parada, resolução, avisos), RLS só leitura;
  - tabela `delivery_dispatch_settings` (máx. de paradas 1–50, padrão 20; montar a próxima com outra na rua, padrão sim), RLS só leitura, escrita por `set_dispatch_settings` (`settings.edit`);
  - funções novas: `store_dispatch_run`, `delivery_run_set_courier`, `courier_report_occurrence`, `resolve_run_stop`, `log_run_notice` (só registra a abertura do aviso; nada é enviado), `delivery_runs_summary` (indicadores reais), `get/set_dispatch_settings`;
  - gatilho novo `orders_run_recheck`: pedido cancelado ou entregue pela tela Pedidos resolve a parada pendente.
- O que não muda:
  - nenhuma permissão, papel, plano ou recurso novo;
  - nenhuma função, política, índice ou gatilho anterior à 0036 alterado (conferido por comparação de esquema);
  - só as 10 funções da própria 0036 foram atualizadas, com as mesmas assinaturas e respostas compatíveis (só chaves novas);
  - erros "não encontrado" das funções novas respondem 404 (`PT404`); as da 0036 ficaram como estavam.
- Mudança de regra (decisão 3): parada "não entregue" deixa a saída parcialmente concluída em vez de encerrada. A tela atual só lista saídas em montagem e na rua, então nada muda nela. Reatribuir pelo seletor de sempre continua resolvendo e conclui a saída. Quando a 0037 for aplicada, o `e2e-dispatch` precisa esperar `partial` nesse passo (ajuste previsto para a etapa 4).
- Testes: `test:db` ALL OK, 948 asserções.
  - 99 novas em `99_delivery_runs_batches.sql`: código por loja, histórico, capacidade, troca de entregador, despacho pela loja e pelo entregador, clique repetido, ocorrências, parcial, as 3 resoluções, resolução pela tela Pedidos e pelo seletor, avisos, indicadores, permissões por papel, 404 entre lojas, fluxo individual e lojas vizinhas intactos;
  - 1 asserção da 0036 atualizada para a regra nova.
- Rollback `ordena-backups/pre-0037-rollback.sql` (fora do repositório), testado:
  - esquema volta idêntico ao da 0036 (funções, colunas, restrições, índices, gatilhos, políticas, permissões e comentários);
  - o teste original da 0036 passa de novo (79);
  - com dados, a saída parcial vira concluída e a parada em nova tentativa volta a ser individual, como na regra da 0036.
- Produção: 0 saídas e 36 migrações (só leitura); 0037 não aplicada. Main em `1669568`; morge intocada.

Despacho em Lote, etapa 4 (Central de Despacho; site + E2E; sem migração nova; só no `fase-h-wip`):
- Página própria `Central de Despacho` (`/app/<loja>/despacho`, menu Operação, permissão `deliveries.view`, recurso `delivery_management`), no Design System:
  - indicadores do dia (prontos, em montagem, na rua, com pendência, concluídas hoje via `delivery_runs_summary`);
  - "Prontos para sair" com filtros de bairro (sem repetir por caixa/acento), região (`delivery_zones`), status (Prontos / Em preparo / Todos), horário (até 15 min, 15 a 30, mais de 30) e pagamento (a cobrar, já pago, por forma); cada pedido mostra código do talão, pagamento, horário, região e observação;
  - sugestões de agrupamento pelo bairro/região digitados (grupos de 2 ou mais), sem distância nem GPS; respeitam a capacidade;
  - entregadores livres/ocupados (livre, montando LOTE, na rua LOTE, em entrega avulsa, pendências, sem login);
  - revisão antes de criar (entregador com situação, reordenar, tirar, totais, aviso de capacidade e da regra "próxima saída"), criando a saída ou adicionando à saída em montagem do entregador;
  - saídas em montagem com LOTE-XXXX, "x de y conferidos", reordenar/tirar, trocar entregador (`delivery_run_set_courier`; a conferência recomeça), despachar pela loja (`store_dispatch_run`, só com tudo conferido e com confirmação), imprimir folha e desfazer;
  - na rua e pendências: situação e motivo da ocorrência por parada, aviso wa.me registrado (`log_run_notice`, "Avisado (N×)"), e resolução de cada parada não entregue: nova tentativa (escolhe o entregador), voltar para a loja (exige `orders.edit`) e cancelar pedido (exige `orders.cancel`, motivo opcional);
  - concluídas hoje com LOTE, entregador, paradas e desfecho, horários, quem despachou (loja e nome, ou entregador) e reimpressão.
- Folha impressa com o código LOTE-XXXX no topo e no título.
- Configurações: cartão "Saídas em lote" com máximo de paradas (1 a 50, padrão 20) e "próxima saída com outra na rua" (`get/set_dispatch_settings`; grava só quem tem `settings.edit`).
- Entregas: o cartão de montagem virou um resumo com link para a Central; a atribuição individual, o "Reatribuir" e o cadastro de entregadores continuam iguais; o selo da parada mostra o LOTE.
- Testes: unitários 318 (5 novos para os auxiliares da Central e o LOTE na folha); banco 948 asserções; `e2e-dispatch` reescrito (capacidade, filtros, sugestões, revisão, troca de entregador, despacho pelo entregador e pela loja, parcial, voltar para a loja, nova tentativa, cancelamento, concluídas, indicadores, permissões) com `ENV_FILE` para apontar a outro backend e `QA_COURIER2_FILE` opcional para a troca pela tela.
- Validação no Supabase local (Docker, Postgres 17, 37 migrações com a 0037), app compilado apontando para ele: `e2e-dispatch` 125/125 em duas lojas novas, `e2e-staff` 49/49, `e2e-owner` 53/53. Contas e lojas de QA só no banco local; nenhuma chave local no repositório.
- Produção intocada: 0037 não aplicada, main em `1669568`, morge intocada. Na publicação, a bateria precisa passar uma 2ª conta de entregador (`QA_COURIER2_FILE`) para a suíte de despacho.

Publicação da migração 0037 e da etapa 4 (Central de Despacho) — 12/12/2026:
- Backups fora do repositório: `pre-0037-baseline.json` (impressão digital de produção), `pre-central-1669568.bundle` (main e `fase-h-wip`), `pre-0037-prod-functions.sql` (as 10 funções substituídas, md5 iguais às do banco local) e `pre-0037-rollback.sql` (mantido).
- Banco: 0037 aplicada em produção (`ordena_0037_dispatch_batches`), 37 migrações. As 28 funções da 0037 têm o mesmo md5 em produção e na aplicação local do arquivo do repositório. Objetos pré-existentes iguais antes e depois: políticas `108 0754bae9…`, índices `148 83ecd0d4…`, gatilhos `85 2d850d07…`, funções antigas `182 fb310083…`, funções de entrega `ca307d59…`, colunas `482 8596fcd3…`. RLS ligado em 52 tabelas (as 2 novas incluídas), 0 sem RLS.
- Main: fast-forward de `1669568` para `d68b00a` e depois para `cfdf328` (correções abaixo). Produção: implantação `dpl_4tmUQLiJzrg1vLRe5RtWwDvAGeAM` (sha `cfdf328`) pronta; ordenaapp.com.br serve `index-BnaNaW4l.js`.
- 1ª bateria em produção (build `d68b00a`): 15 das 16 suítes sem falha; despacho 119/125.
  - Achado real, pequeno: depois de subir, descer, tirar ou despachar na Central, os botões voltavam a ficar ativos antes de o quadro recarregar. Um clique rápido podia mandar ao servidor a ordem antiga. Correção em `fc5410b` (as ações esperam o recarregamento) e em `cfdf328`: no `useData`, uma recarga superada por outra, por exemplo um evento em tempo real, agora espera a mais recente em vez de resolver cedo. O descarte de respostas antigas continua igual.
  - Só no teste: a folha busca a saída no servidor antes de imprimir, e a tela Entregas carrega os dados depois do título. O teste usava esperas fixas curtas; agora espera o conteúdo esperado (`fc5410b`, `94cd3ee`).
  - Repetições da suíte de despacho em lojas novas: 123/125 (só o teste da tela Entregas), depois 124/125 (o descer, resolvido pela correção do `useData`).
- Bateria completa repetida em ordenaapp.com.br com o build final `cfdf328`, contas e lojas novas, todas sem falha: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 48/48, storefront 71/71, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, pausa/esgotado 32/32, mesas 52/52, despacho 125/125. O despacho incluiu a troca de entregador pela tela com a 2ª conta (`QA_COURIER2_FILE`): ida, volta e 2 trocas no histórico. Prévia do link 24/24 (antes e depois das correções).
- Testes locais: typecheck, vitest 318/318.
- Limpeza: 22 lojas e 36 contas `qa.dsh.*` removidas após backup (`/home/user/ordena-backups/qa-*-20261212-*`, inclusive `delivery_run_events` e `delivery_dispatch_settings`); imagens das lojas de QA apagadas do storage antes. Ficaram 0 lojas QA, 0 contas QA, 0 saídas, 0 entregas, 0 entregadores e 0 arquivos órfãos. Arquivos locais com senhas de QA apagados.
- `morge`: configurações (`8e04f84a…`), loja (`fdf097a4…`), produtos (`322108bc…`), 5 arquivos e permissões (`949c6787…`) com os mesmos hashes; morge-check: cardápio visível, sem preparação, sem escritas. A loja tem agora 4 pedidos. O 4º (no salão, manual, 12/12 19:33 UTC) é movimento real da própria loja, feito por ela; os 3 anteriores continuam com o mesmo hash (`3c437f8e…`).
- Planos (`32646ca6…`), entitlements (`bafbfa97…`) e os 20 recursos iguais; `morgr` com 58 permissões. Os 1970 registros antigos de auditoria sem loja continuam como estavam.

Despacho em Lote, etapa 5 (Minhas rotas no painel do entregador; site + E2E; sem migração; só no `fase-h-wip`, main em `6d115d9`):
- Minhas entregas, mobile-first:
  - cada saída na rua (ou parcialmente concluída com parada devolvida ao entregador) vira o cartão "Rota LOTE-XXXX" com status, contagem (pedidos, entregues, não entregues, a entregar), horários (montada, saiu) e a próxima parada;
  - paradas na ordem da loja; as encerradas viram uma linha com o desfecho e o motivo;
  - entregas avulsas em seção própria;
  - "Rotas de hoje encerradas" com o resumo;
  - a conferência mostra o LOTE, a contagem e a hora da montagem.
- Por parada, só com o endereço cadastrado:
  - "Google Maps" (link oficial de busca), "Waze" (deep link oficial com navegação) e "Copiar" (área de transferência, com alternativa para navegador antigo);
  - cidade/UF da loja completam o endereço, porque o checkout não pede cidade;
  - validação: sem rua, sem número ou número inválido desativa os mapas e orienta ligar ou registrar "Endereço incorreto"; "s/n", sem bairro ou sem cidade abrem com aviso;
  - sem GPS, sem rastreamento e sem cálculo de distância/rota (o E2E confere zero chamadas de geolocalização e nenhuma requisição a serviços de mapa).
- "Não entregue" pede um dos 4 motivos (cliente ausente, endereço incorreto, recusada, problema na entrega; o último exige descrição) e grava pela `courier_report_occurrence` da 0037. A loja resolve na Central, como antes.
- O código do talão e o QR também abrem a parada durante a rota: o mesmo link confere na montagem e, na rua, leva à parada (foco e destaque), inclusive na nova tentativa. Há também o campo "Abrir parada" para digitar o código. Código inválido ou de outro entregador é recusado na hora.
- Dados: sem função nova. A tela junta `courier_my_deliveries` com as linhas de `deliveries` e `delivery_runs` que a RLS já deixa o próprio entregador ler. Uma saída que ele não pode ler (nova tentativa passada a ele numa saída de outro) aparece como entrega avulsa.
- Achado do E2E: o mínimo de 44 px do botão base (`pointer-coarse:min-h-11`) vencia o `min-h-12/14` no celular, então os botões "grandes" do entregador mediam 44 px. Agora usam altura fixa: 56 px na ação principal e 48 px nas demais. Registrado no DESIGN-SYSTEM.
- Testes:
  - unitários 338 (20 novos em `courierRoute.test.ts`: validação de endereço, links, resumo, motivos, código → parada, composição das rotas);
  - novo `scripts/e2e-routes.mjs` (53 verificações: LOTE, horários e ordem, Maps/Waze/Copiar, endereço inválido e s/n, código e QR abrindo a parada, os 4 motivos no servidor, saída parcial, nova tentativa, avulsa, iPhone SE, sem GPS, permissões e isolamento);
  - `e2e-dispatch` e `e2e-staff` atualizados para os novos nomes ("Abrir a parada N no Google Maps", diálogo de motivo), com o mesmo número de verificações.
- Validação no Supabase local (Docker, 37 migrações), app compilado apontando para ele: `e2e-routes` 53/53, `e2e-dispatch` 125/125, `e2e-staff` 49/49, `e2e-owner` 53/53. Contas e lojas de QA só no banco local.
- Produção intocada: nenhuma migração, main em `6d115d9`, morge intocada. Na publicação, a bateria passa a ter 17 suítes (com `e2e-routes`).


Publicação da etapa 5 (Minhas rotas), 13–15/12/2026:
- Backup `pre-rotas-6d115d9.bundle` e baseline `pre-rotas-baseline.json` (fora do repositório); main avançado por fast-forward para `e543a5a` e depois `5f70d4f`; ordenaapp.com.br servindo o build novo (Central `Dispatch-ByfvsslE.js`, `CourierPanel` com "Abrir parada", "Registrar ocorrência" e o link do Waze).
- Bateria em ordenaapp.com.br, 17 suítes: nav 180/180, ui 70/70, owner vazia 53/53, shift 32/32, print 32/32, orders 48/48, storefront 71/71, menu 38/38, import 62/62, wizard 30/30, staff 49/49, owner com dados 39/39, public 77/77, pausa/esgotado 32/32, mesas 52/52, rotas 53/53, despacho 125/125; prévia do link 24/24.
- Despacho precisou de duas correções, ambas achadas em produção:
  - teste: a região do pedido chega numa consulta própria depois da lista; o teste agora espera o nome aparecer (124/125 na primeira execução);
  - defeito real da Central: "Confirmar nova tentativa" logo depois de "Despachar pela loja" era ignorado sem aviso, porque a ação anterior ainda recarregava o quadro (os eventos em tempo real do entregador prolongam a recarga) e `act()` descartava o clique. Os botões que gravam agora ficam desativados enquanto outra ação está em andamento (`5f70d4f`, só tela). Reexecutado numa loja nova: 125/125.
- Limpeza: 13 lojas e 23 contas de QA removidas após backup com login do dono e remoção das imagens (`*-20261215-*`); 0 QA; 0 arquivo órfão no storage.
- Banco igual ao baseline: políticas, índices, gatilhos, funções (antigas e da 0037), colunas, 101 políticas, RLS em 52/52 tabelas, 37 migrações (última `20261212193235`); planos, entitlements, 20 recursos e permissões da `morge` com os mesmos hashes; `morgr` com 58.
- `morge`: configurações, cadastro da loja, pedidos anteriores e os 5 arquivos com os mesmos hashes. Mudaram só itens feitos pelo próprio dono em 13/12, conferidos pela auditoria (nenhuma conta ou script de QA): 1 pedido novo (entregue), 2 entregadores sem login, 1 funcionário, 1 produto editado e as permissões salvas de novo (mesmo conteúdo). morge-check: cardápio visível, nada em preparação, 0 escritas.

Evolução da engenharia, etapa 2: Playwright Test (15/12/2026, só no `fase-h-wip`; sem mudança no app, no banco ou no bundle de produção):
- `@playwright/test` 1.63.0 (mesma revisão do Chromium instalado), `playwright.config.ts` com os projetos desktop, iPhone 13 e iPhone SE, mais iPad Mini, iPad Pro 11 e iPad Mini paisagem só para a navegação. Em falha ficam captura, trace, vídeo e contexto do erro; relatório HTML em `playwright-report/` (fora do git).
- Scripts: `test:e2e` (tudo), `test:e2e:file` (exige arquivo ou filtro), `test:e2e:ui` (modo visual), `test:e2e:report` (relatório), `test:e2e:types`. O antigo `test:e2e` do backend virou `test:e2e:remote`.
- Helpers em `tests/e2e/helpers/`: travas de QA (slug `qa-*`/`teste-*`, loja marcada como teste, morge recusada, credenciais só de arquivo fora do repositório, chave administrativa recusada), verificação nomeada `check` (substitui as 20 cópias de `ok`), observação de erros/escritas/diálogos nativos, login, foco e rolagem, contador "N/M verificações aprovadas" por suíte e projeto, e provisionamento/limpeza que só aceitam o Supabase local.
- Migradas as suítes de leitura, navegação e públicas, com as mesmas verificações:
  - `ui.spec.ts` (de `e2e-ui`): 70 iguais + 35 no iPhone SE;
  - `nav.spec.ts` (de `e2e-nav`): 180 iguais + 38 no iPhone SE;
  - `link-preview.spec.ts` (de `check-link-preview`): 24.
- Validação:
  - Supabase local (Docker, 37 migrações), app compilado apontando para ele, loja criada pelo helper: antigas `e2e-ui` 70/70 e `e2e-nav` 180/180; novas 323/323 e, repetidas duas vezes, 646/646, sem instabilidade;
  - prévia do link em ordenaapp.com.br (só leitura): antiga 24/24, nova 24/24;
  - conferido de propósito que uma verificação falha derruba o teste, aparece no total e gera captura, trace e vídeo.
- A bateria oficial continua sendo `scripts/e2e-*.mjs`; as suítes novas rodam ao lado até cada migração ter o mesmo número de verificações por duas publicações. `@axe-core/playwright`, `@testing-library/react` e `prettier` aprovados para as próximas etapas (ainda não instalados).

Evolução da engenharia, etapa 3: Storybook (15/12/2026, só no `fase-h-wip`; sem mudança visual, no banco ou no bundle de produção). Guia: `docs/STORYBOOK.md`.
- Storybook 11.0.5 (`storybook`, `@storybook/react-vite`, `@storybook/addon-docs`, `@storybook/addon-a11y`) em devDependencies, versão fixa; compatível com Vite 8, React 19 e TypeScript 7 pelos peers; 0 avisos de peer e 0 vulnerabilidades.
- `.storybook/` com as fontes e o `src/index.css` do app, alternador de tema (claro, escuro = MASTER, noturno = home/descoberta) com molduras feitas das peças reais, viewports iguais aos do Playwright e addon de acessibilidade.
- Sem Supabase: `@/lib/supabase` e `@/lib/tenant` trocados por mocks só no Storybook, sem `.env`; plano, limites e permissões de exemplo por história. Dados de exemplo só em `stories/exemplos.ts`.
- Scripts `storybook`, `build-storybook` e `typecheck:stories`; `storybook-static/` no `.gitignore`.
- 83 histórias: os 29 exports de `ui.tsx`, os 5 estados obrigatórios nos 3 temas, os bloqueios por plano e permissão nos 3 temas (com o modal real de P0402/P0403), `PanelShell`, marca e peças noturnas, e a página de design system como guia de tokens. Tooltip, avatar, paginação, pesquisa e dropdown não existem como componentes no app e não foram inventados; a cobertura mostra os padrões que as telas usam.
- Achado e corrigido durante a validação: o Tailwind 4 escaneava `stories/` e acrescentava 3 classes ao CSS de produção. `src/index.css` agora exclui `stories/` e `.storybook/`, e só o Storybook as inclui de volta (plugin em `.storybook/main.ts`).
- Validação: `build-storybook` concluído; as 83 histórias abertas no Chromium com 0 erros e 0 requisições externas; Manrope carregada; smoke test do modo dev aprovado; nenhum segredo nem endereço do Supabase no `storybook-static/`; `npm run build` com `dist/` idêntico (sha256) ao do commit anterior; 338/338 testes unitários; tipos do app e das histórias sem erros.
- Limitação: com TypeScript 7 o Storybook não gera a tabela automática de props; a correção dele exigiria trocar o pacote `typescript` do projeto, então o docgen ficou desligado e os controles vêm das próprias histórias.

Evolução da engenharia, etapa 4: qualidade geral (15/12/2026, só no `fase-h-wip`; banco nas 37 migrações, RLS e regras de negócio intactos, morge sem nenhum acesso). Pontos da `docs/AUDITORIA_ENGENHARIA.md`, sem refatoração grande.
- **Erro de carga nas telas operacionais (A1–A4).** Pedidos, Central de Despacho e Entregas não confundem mais falha de rede com lista vazia:
  - sem dados ainda → `LoadError` (`role="alert"`) por seção ("Não foi possível carregar os pedidos / os entregadores / as saídas…") com "Tentar de novo", que mostra carregando até a recarga terminar;
  - já havia dados e a recarga falhou → os dados continuam na tela e aparece `StaleDataAlert` (`Alert` `warning`, `role="status"`): "Mostrando os últimos dados carregados; podem estar desatualizados";
  - em Pedidos, falha só na verificação de pedidos novos tem aviso próprio ("Não foi possível verificar pedidos novos").
  - `useData` ganhou tempo limite (20 s, `settleQuery`): consulta que não responde vira erro "A consulta demorou demais para responder." em vez de carregando eterno; exceção de rede vira "Sem conexão com o servidor." (`loadErrorText`). As demais telas usam o mesmo `useData` e herdam o tempo limite sem mudança visual.
- **Ações concorrentes (`useBusy`).** `src/lib/busy.ts` (lógica pura, testada) + `src/lib/useBusy.ts`: uma ação por vez, chave por ação, liberação garantida em sucesso, erro ou tempo limite (30 s, com toast de aviso "Confira o pedido antes de tentar de novo"); um término atrasado não libera uma ação mais nova. Substitui os controles duplicados de Pedidos (imprimir, mover, receber), Despacho (todas as ações e a revisão) e Entregas (salvar entregador, atribuir entrega, que antes não tinha trava).
- **Tokens de cor.** 53 ocorrências de `red/amber/emerald/green/yellow…` cruas em 11 arquivos trocadas pelos tokens `success/warning/danger/info`; 18 tokens novos em `src/index.css` com os mesmos valores da paleta (23/23 conferidos no CSS gerado), então nada muda na tela. Única diferença visível: o ícone do toast de sucesso passou de `emerald-400` para `success-400` (verde do DS, tom muito próximo). Manrope e os temas claro, escuro e noturno intactos. Tons categóricos de `Badge` (`blue/sky/violet/teal/orange`) continuam, por serem categorias e não estados.
- **ESLint (diagnóstico).** ESLint 9.39.5 + `typescript-eslint` 8.76.0 + `react-hooks` 7.1.1 + `jsx-a11y` 6.10.2 + `globals` (devDependencies, versão fixa, 0 vulnerabilidades), `eslint.config.js` e `npm run lint`. Resultado: **0 erros, 45 avisos**. Corrigidos só problemas reais, sem mudar comportamento: `any` em `plans.ts`, `let`→`const`, espaços invisíveis literais (NBSP/NNBSP/BOM) em expressões regulares trocados por ` `/` `/`﻿` (`ticket.ts`, testes e 7 scripts E2E), importação e variáveis sem uso no simulador de cobrança. Nada vai para o bundle de produção.
  - TypeScript: o `typescript-eslint` só aceita TS < 6.1 e o pacote do TS 7 não tem API em JavaScript. Usada a convivência oficial da transição: `typescript` = TS 6.0 (API para ferramentas) e `@typescript/native` = TS 7.0.2 (o `tsc` do projeto continua 7.0.2; `npm run typecheck` e `build` iguais).
  - Avisos que ficam como diagnóstico, para correção por tela em etapas próximas: 21 `set-state-in-effect`, 3 `refs`, 3 `purity`, 1 `use-memo`, 2 `exhaustive-deps` (React Compiler); 4 `no-noninteractive-tabindex`, 3 `label-has-associated-control`, 2 `no-autofocus`, 5 de clique em elemento sem papel interativo (fundo de `Modal`, `Drawer` e `confirmAction`, que já fecham com Esc e prendem o foco) e 1 `interactive-supports-focus` (o `Menu`, cujo foco vai para os itens).
  - Achado registrado, não corrigido: `scripts/e2e-storefront.mjs:295` tem uma verificação que sempre passa (`.every((n) => true)`); marcada com comentário para ser reescrita com o critério certo.
- **Testes.**
  - Unitários: 9 novos (`busy.test.ts`: trava, liberação em erro, tempo limite, término atrasado, `settleQuery`, mensagens) — **347/347**.
  - Playwright: `tests/e2e/load-errors.spec.ts` simula falha de rede (requisição abortada) e servidor que não responde (tempo limite) só nas leituras de `orders`, `delivery_runs`, `couriers` e RPCs de leitura; confere o erro por seção, a recuperação com um único "Tentar de novo", que nenhuma escrita é feita, e (só no Supabase local) que dados antigos continuam visíveis com o aviso. 33 verificações × 3 projetos; repetido duas vezes, 198/198.
  - Bateria Playwright completa (Supabase local, 37 migrações): 33 aprovados, 6 pulados (prévia de link só em domínio real), **422/422** verificações.
  - Bateria oficial nas telas alteradas, Supabase local: `e2e-dispatch` **125/125** (com contas de entregador), `e2e-orders` **48/48**, `e2e-print` **32/32**. `e2e-orders` e `e2e-print` agora aceitam `ENV_FILE` como o `e2e-dispatch` (sem ele, nada muda).
  - Observado no caminho: ao tentar criar o 11º entregador numa loja de QA no plano de teste, o limite do plano (10) bloqueou corretamente; o teste passou a editar um entregador existente.
- **Storybook.** 4 histórias novas em *Carregamento, vazio e erro* (LoadError com recarga em andamento, tempo limite, `StaleDataAlert`, tela operacional com erro por seção) e o estado "erro" de *Estados obrigatórios* mostrando também o aviso de dados desatualizados; o texto de exemplo repetido ("Verifique sua conexão. Verifique a conexão…") trocado por um erro realista. `build-storybook` concluído; **87 histórias** abertas no Chromium com 0 erros e 0 requisições externas; nenhum segredo nem endereço do Supabase em `storybook-static/`.
- **Validação final.** `npm run typecheck`, `typecheck:stories`, `test:e2e:types`: sem erros. `npm run build`: concluído (o bundle muda nesta etapa, como esperado, pelas telas novas de erro). `npm run lint`: 0 erros.

Equipe: cadastro e convite de funcionários simplificados (15/12/2026, só no `fase-h-wip`; banco nas 37 migrações, RLS, `add_member`, `staff-invite` e as checagens de permissão e de limite intactos; morge e planos sem nenhum acesso).
- **Diagnóstico do fluxo anterior.**
  - Conta que já existe: `add_member` vincula na hora; conta nova: `staff-invite` cria o convite por e-mail (`inviteUserByEmail`, volta para `/entrar`) e vincula pelo mesmo `add_member`. As regras ficam no servidor.
  - Por que o teste prático travava: (1) depois de adicionar, a tela só mostrava um toast; o dono não tinha o que mandar ao funcionário. (2) **O link do e-mail de convite caía em `/entrar` já com sessão, e a tela pedia uma senha que o convidado nunca criou.** (3) Entregador adicionado não recebia entregas até alguém ligar o acesso a um cadastro em Entregas, sem nenhum aviso. (4) O papel era um `select` sem explicação, e um erro do convite virava "Verifique se a função staff-invite está publicada".
  - Dependência externa que continua: em produção o e-mail de convite depende do SMTP próprio (pendente, ver "Não validado"). Quem já tem conta é adicionado na hora e não depende de e-mail.
- **Tela Equipe** (`src/pages/app/Team.tsx`, peças em `src/components/team.tsx`, textos em `src/lib/team.ts`):
  - bloco "Como funciona em 3 passos" (adicionar, enviar o acesso, a pessoa entra em `/entrar`);
  - função escolhida em cartões (Atendente, Cozinha, Entregador, Gerente e os papéis personalizados da loja; nunca Proprietário), cada um com "para quem é" e "o que acessa"; as permissões reais da função ficam recolhidas em "Ver permissões desta função";
  - formulário enxuto: nome, e-mail de login e WhatsApp opcional (só para abrir a conversa; não é salvo);
  - `useBusy` no envio, na troca de papel, em revogar/reativar e em salvar permissões (duplo clique gera uma chamada só);
  - confirmação "Funcionário adicionado" ou "Convite enviado" com resumo (nome, função, e-mail, situação), mensagem pronta com os 3 passos, "Copiar acesso" e "Enviar no WhatsApp" (`wa.me`, com o número se informado); para Entregador, "Criar cadastro de entregador" (o mesmo `upsert_courier` da tela Entregas, com `couriers.manage`) ou o atalho para Entregas;
  - erro do convite em linguagem simples pelo status da função (limite do plano, sem permissão, e-mail não enviado, conexão), com "Nada foi alterado";
  - estados: carregando (`PageSkeleton`), vazio ("Nenhum funcionário ainda" + "Adicionar o primeiro funcionário"), erro com "Tentar de novo" e aviso de dados desatualizados. Tokens do DS e Manrope.
  - Nomes acessíveis usados pelos testes preservados: título "Equipe", "Adicionar funcionário", "Adicionar", campos "Nome" e "E-mail de login", seletor "Papel", "Revogar"/"Reativar", abas "Funcionários" e "Papéis e permissões".
- **Primeiro acesso do convidado:** o link do convite (`#...&type=invite`) é reconhecido na carga (`isInviteLink` em `src/lib/authFlow.ts`) e, assim que a sessão do link é lida, leva a `/redefinir-senha?convite=1`: "Crie sua senha de acesso", "Senha criada", "Continuar para o painel". Link vencido ou já usado cai no aviso de link expirado que já existia em `/entrar` (com "Esqueci minha senha"). Só frontend: a função `staff-invite` não mudou.
- **Testes.**
  - Unitários: `team.test.ts` (9: ordem dos cartões, proprietário nunca oferecido, textos, mensagem, wa.me, erros) e `isInviteLink` (2) — **358/358**.
  - Playwright `tests/e2e/team.spec.ts`, 3 projetos (desktop, iPhone 13, iPhone SE): "Como funciona", cartões, permissões recolhidas, validação do e-mail, nada gravado (só leitura); carregando, erro e "Tentar de novo", vazio com atalho (simulados no navegador); e, só no Supabase local: conta existente adicionada, duplo clique com uma chamada só, cópia real da mensagem, wa.me com e sem número, convite de conta nova, cadastro de entregador ligado, **e-mail de convite real capturado pelo Mailpit, criação da senha pelo link, entrada no painel como Entregador e novo login com a senha**, e revogação. **156/156**; repetido duas vezes, **312/312**.
  - Bateria Playwright completa (Supabase local): 42 aprovados, 6 pulados (prévia de link só em domínio real), **578/578**.
  - Bateria oficial, Supabase local: `e2e-staff` **49/49** (Cozinha e Entregador), `e2e-owner` (loja vazia, abre a Equipe) **53/53**.
  - Local: o runtime de funções em container não aceita a CA do proxy deste ambiente; o código real da `staff-invite` rodou com Deno no host (chaves locais de demonstração) e o navegador foi encaminhado a ele com `STAFF_INVITE_URL`. Nada de produção foi usado.
- **Storybook:** `Telas/Equipe` com 12 histórias (como funciona, cartões, entregador escolhido, enviando, confirmação de conta existente e de convite com o passo do entregador, cópia recusada, erro do convite, carregando, vazio, erro, desatualizado). **99 histórias**, 0 erros, sem rolagem lateral a 375 px.
- **Validação:** `npm run build`, `npm run build-storybook`, `npm run test:e2e:types`, `typecheck`, `typecheck:stories` sem erros; `npm run lint` 0 erros (os mesmos 45 avisos).

Publicação da etapa 4 (qualidade geral) e da nova Equipe, 16/12/2026:
- Pré-checagem: árvore limpa; `npm run build` concluído; unitários **358/358** (29 arquivos); nenhuma mudança em `supabase/` entre `main` e `fase-h-wip`; produção com 37 migrações (última `20261212193235`).
- Backup `pre-etapa4-ca3aa2c.bundle` (verificado) e baseline `pre-etapa4-baseline.json` (fora do repositório). `main` avançado por fast-forward de `ca3aa2c` para `8e2e2d0`; deploy de produção `dpl_BqAdUbiP4f2zzJTCWMk3vT47BTw3` READY; ordenaapp.com.br servindo o build novo (`index-BRTEZ7_d.js`, `Team-BHTYVa_k.js` com "Como funciona em 3 passos"); `/entrar` 200.
- Validação em produção só com 2 lojas temporárias `qa-dsh-ep4`/`qa-dsh-op4` (plano pro, marcadas como teste) e 4 contas `@ordena.test` (dono, dono com equipe, cozinha, entregador):
  - Playwright (`npm run test:e2e` com `BASE_URL` de produção): 38 aprovados, 10 pulados (testes de escrita que só rodam no Supabase local e parte da prévia de link), **521/521** verificações;
  - bateria oficial: `e2e-orders` **48/48**, `e2e-staff` **49/49**, `e2e-owner` com dados **39/39**; tela Equipe conferida por captura.
- Limpeza: inventário salvo em `qa-etapa4-20261216.json` (fora do repositório); removidas, numa transação com travas (só lojas de teste com esses slugs, nenhum membro externo, nenhuma conta QA em outra loja), as 2 lojas (8 pedidos, 4 vínculos, 1 entregador, 0 arquivos) e as 4 contas. `supabase/scripts/remove_qa_data.sql` **não** foi usado: ele apaga toda loja marcada como teste, e a loja de teste `teste-basic-d2b941` já existia antes desta publicação e não pertence a esta validação; ela foi preservada.
- Banco igual ao baseline depois da limpeza, nos mesmos hashes: 110 políticas, 168 índices, 93 gatilhos, 210 funções, 524 colunas, RLS em 52/52 tabelas, 37 migrações; planos, entitlements, 20 recursos e permissões da `morge` iguais; 3 lojas, 4 contas, 0 contas QA, 0 arquivo órfão.
- `morge`: configurações, cadastro, 1 produto, 5 pedidos, 2 membros, 2 entregadores e 5 arquivos com os mesmos hashes; morge-check: cardápio visível, nada em preparação, 0 escritas.
- Continua pendente (ação do proprietário): SMTP próprio para o e-mail de convite em produção; quem já tem conta é adicionado na hora.

Evolução da engenharia de frontend, camada 1: Sonner + Motion (17/12/2026, branch `feat/ui-layer-1-sonner-motion` a partir de `fase-h-wip` em `7fc4d2e`; sem mudança em `supabase/`, migrações, RLS, planos, `morge` ou na loja de teste pré-existente; shadcn/ui e dnd kit ficam para a próxima camada).
- **Pacotes** (versão fixa, 0 vulnerabilidades): `sonner` 2.0.8 e `motion` 15.0.3.
- **Notificações (Sonner), ponto único** em `src/lib/notify.tsx`:
  - `<Notifications />` montado uma vez pelo `ToastProvider` (que continua montando também a confirmação); no topo e ao centro, região "Notificações", até 4 visíveis.
  - `notify.success/error/warning/info(texto, { description, action, duration, id })`, `notify.copy(texto, { success, failure })` e `notify.dismiss`. As 74 chamadas `toast(texto, tom)` das telas continuam iguais: `useToast()` agora chama o mesmo módulo.
  - Cartão próprio com os tokens do DS (mesmas cores, ícones e botão "Fechar aviso" de 44 px no toque); erro com `role="alert"`; mesmos tempos de antes (3,5 s / 7 s).
  - Cópia unificada: as 3 cópias de `copyText` (Divulgação, Wizard, Painel do entregador) e a da Equipe passaram a usar `notify.copy` (mesmas mensagens).
  - Achado e corrigido na validação (script `e2e-routes`): o Sonner pausa o tempo do aviso enquanto o ponteiro está sobre ele, e no celular um toque deixa esse "hover" parado; um aviso ficou cobrindo "Abrir parada" sem sumir. Agora só o cartão pega clique (a faixa larga em volta deixa passar) e todo aviso sai no máximo 5 s depois do tempo normal, mesmo pausado.
- **Movimento (Motion)** em `src/lib/motion.ts` (presets `fade`, `sheetUp`, `dialogIn`, `drawerIn`, `pop`, `rise`, `stagger`, com os tokens `--ease-ordena` e `--duration-*`) e `src/components/motion.tsx` (`MotionProvider` com `LazyMotion` estrito e `reducedMotion="user"`, `Reveal`, `Presence`):
  - aplicado em `Modal`, `Drawer`, confirmação e `Menu` (substitui as animações CSS `ui-overlay/ui-sheet/ui-pop/ui-drawer`), em `LoadError`, no cartão de confirmação da Equipe e no pedido **novo** que chega na fila de Pedidos (os outros aparecem parados);
  - só entrada: fechar continua imediato (foco volta na hora; nenhum teste que espera o diálogo sumir mudou de comportamento).
- **Bundle**: os recursos de animação (28 KB gzip) carregam num pedaço à parte; o bundle principal foi de 159 para 177 KB gzip (+18 KB, a maior parte do Sonner). Com as animações no pedaço principal seriam +43 KB.
- **Testes**:
  - unitários: `notify.test.ts` (tempos, API antiga, atalhos, id, fechar, copiar com sucesso/erro, tempo máximo e prazo renovado por id) e `motion.test.ts` (tokens, durações ≤ 200 ms, estado final natural, folha/diálogo por largura, teto do escalonamento) — **373/373**;
  - o teste do aviso do kit (`ui.spec.ts` e `scripts/e2e-ui.mjs`) passou a esperar até 3 s pelo aviso em vez de olhar na hora (o Sonner monta o aviso um quadro depois do clique; no iPhone 13 a olhada imediata falhava);
  - Supabase local (Docker, 37 migrações), build apontando para ele, `staff-invite` servida com Deno e chaves locais: Playwright completo 42 aprovados, 6 pulados, **578/578** verificações (o mesmo total de antes, repetido depois de cada correção); bateria oficial `e2e-orders` **48/48**, `e2e-dispatch` **125/125**, `e2e-routes` **53/53**, `e2e-staff` **49/49**. `e2e-ui`/`e2e-nav` não rodaram contra o local porque leem só o `.env.local` de produção; as versões Playwright deles (`ui.spec`, `nav.spec`) passaram. Lojas e contas QA locais removidas (0 restantes).
- **Checagens**: `typecheck`, `typecheck:stories`, `test:e2e:types` sem erros; `npm run lint` 0 erros e 39 avisos (eram 45; os 6 a menos **não** são correção: o plugin `jsx-a11y` não analisa elementos `m.div`, e o comportamento de teclado e mouse desses diálogos e do menu é o mesmo); `npm run build` e `npm run build-storybook` concluídos.
- Produção intocada: nada publicado; `main` continua em `7fc4d2e`.

Análise de uso com PostHog (17/12/2026, commit separado no branch `feat/ui-layer-1-sonner-motion`, em cima da camada 1; **desligado** até haver chave; nada publicado; sem mudança em `supabase/`, migrações, RLS, planos, `morge` ou `teste-basic-d2b941`).
- `posthog-js` 1.465.0 (versão fixa, 0 vulnerabilidades).
- **Ponto único** `src/lib/analytics.ts`: `trackEvent`, `identifyUser`, `resetAnalytics`, `startAnalytics`. Liga só com `VITE_POSTHOG_KEY` (host opcional `VITE_POSTHOG_HOST`, padrão `https://us.i.posthog.com`). Sem chave é no-op: o pacote nem é baixado. Mesmo com chave fica desligado em testes (`MODE=test`), no Storybook (`STORYBOOK`) e em automação (`navigator.webdriver`, Playwright).
- **Carga sob demanda**: `src/lib/posthog-loader.ts` vira um pedaço separado (115 KB gzip), pedido só com chave e só depois do `load` da página; eventos anteriores esperam numa fila de até 50; falha no download (bloqueador, rede) é silenciosa. Bundle principal: +1,6 KB gzip (177,1 → 178,7 KB).
- **Privacidade** (`posthog-loader.ts`): sem autocapture, rageclick, dead clicks, exceções, performance e heatmaps; gravação de sessão desligada; textos e atributos mascarados; sem pesquisas, experimentos, tours, flags e scripts externos; `respect_dnt`; sem IP; sem referência salva; `person_profiles: identified_only`; tela vista enviada por nós (não automática).
  - `sanitizeProps`: só chaves de uma lista fechada e valores simples (texto curto sem espaço nem "@", número, booleano).
  - `normalizeRoute`: token do acompanhamento → `/pedido/:token`, loja → `:loja`, ids → `:id`; query e `#` (inclusive `#access_token` do convite) caem.
  - `scrubEvent` (no `before_send` de todo evento): URL com rota normalizada, referência só com a origem, e remove chaves com e-mail, telefone, senha, hash, documento, endereço, cliente, título e UTM.
- **Eventos prontos**: tela vista (`$pageview` com `route` e `area`, via `RouteAnalytics` no `App`); `content_copied` (`kind`: link da loja no Assistente e na Divulgação, mensagem de boas-vindas, mensagem de acesso da Equipe, endereço no Painel do entregador; via `notify.copy`); `team_member_added` (`added`/`invited` + função); `order_created` na vitrine (tipo de entrega, forma de pagamento, nº de linhas, cupom sim/não — sem nome, telefone, endereço, itens ou valores); `order_status_changed` na fila (de/para). Eventos de negócio ignoram lojas de teste (`is_test`). `identifyUser` usa só o id interno da conta (+ se é da plataforma e quantas lojas); `resetAnalytics()` no `signOut` e no evento `SIGNED_OUT` (outra aba ou sessão expirada).
- **Validação**:
  - unitários: `analytics.test.ts` (desligado sem chave e quando marcado como desligado — o pacote nunca é carregado; carga única com host padrão ou informado; fila em ordem; falha de download sem erro; identificação só por id; sanitização; normalização de rotas; `scrubEvent`) — **395/395**;
  - sonda com chave de teste e receptor local (Chromium com user agent comum): telas `/`, `/lojas?mesa=4`, `/pedido/<token>`, `/redefinir-senha#access_token=…`, `/<loja>`, `/entrar` saíram como `/`, `/lojas`, `/pedido/:token`, `/redefinir-senha`, `/:loja`, `/entrar`; e-mail e senha digitados, token, `#access_token` e query **não** aparecem em nenhum envio; 0 autocapture, 0 requisição externa, 0 erro. Com loja local temporariamente fora do modo teste (devolvida depois): `order_status_changed` (`pending`→`confirmed`, só `tenant_id/from/to`) e `content_copied` (`store_link`) chegaram; nome e telefone do cliente, e-mail, senha e slug não; a identificação usou o id interno da conta e o "Sair" trocou para um id anônimo novo;
  - o mesmo build com chave rodando como automação (Playwright): 0 envios; Storybook gerado **com** a chave no ambiente e aberto como navegador comum: 0 requisições para fora e 0 erros;
  - build sem chave: 0 requisições ao PostHog, nada gravado no navegador, 0 erros; Playwright completo (Supabase local) **578/578**; `e2e-orders` **48/48**; `e2e-staff` **49/49**.
- **Antes de ligar em produção** (decisão do proprietário): a Política de Privacidade publicada (seção 5 de `Legal.tsx`) e `docs/LGPD.md` dizem que o ORDENA não usa ferramentas de análise de terceiros. Com a chave definida isso deixa de ser verdade: o texto precisa ser atualizado antes (o que é coletado, finalidade, PostHog como operador, país dos servidores conforme o host US/UE).

Publicação da Camada 1 (Sonner + Motion) e do PostHog desligado, 17/12/2026:
- Pré-checagem: árvore limpa; `npm run build` concluído; unitários **395/395** (32 arquivos); lint 0 erros (39 avisos); nenhuma mudança em `supabase/` entre `main` e o branch; produção com 37 migrações (última `20261212193235`), RLS 52/52. Na Vercel não existe `VITE_POSTHOG_KEY` (só as duas variáveis do Supabase), então a análise de uso fica desligada.
- Backup `pre-camada1-7fc4d2e.bundle` (verificado) e baseline `pre-camada1-baseline.json` (fora do repositório). `main` e `fase-h-wip` avançados por fast-forward de `7fc4d2e` para `f085af9`; deploy de produção `dpl_BhAJ3KtV5eyez4U4XFXdeK4hAtNz` READY; ordenaapp.com.br servindo `index-BuuV3i22.js` com os pedaços `motion-features` e `posthog-loader`; `/entrar` 200. Navegando por `/`, `/entrar` e `/para-lojistas` em produção: 0 requisições para fora (nenhuma ao PostHog), nada do PostHog gravado no navegador, 0 erros.
- Validação em produção só com 4 lojas temporárias `qa-dsh-ep5`/`op5`/`rp5`/`dp5` (plano pro, marcadas como teste) e 9 contas `@ordena.test`:
  - Playwright (`npm run test:e2e` com `BASE_URL` de produção): 38 aprovados, 10 pulados (escritas que só rodam no Supabase local e parte da prévia de link), **521/521** verificações;
  - bateria oficial: `e2e-ui` **70/70**, `e2e-nav` **180/180**, `e2e-orders` **48/48**, `e2e-staff` **49/49**, `e2e-owner` com dados **39/39**, `e2e-routes` **53/53**, `e2e-dispatch` **125/125**; verificação da morge: cardápio visível, nada em preparo, 0 escritas.
- Limpeza: inventário salvo em `qa-camada1-20261217.json` (fora do repositório); removidas, numa transação com travas (só lojas de teste com esses 4 slugs, nem morge nem `teste-basic-d2b941` na lista, nenhum membro externo, nenhuma conta QA em outra loja ou dona de outra loja), as 4 lojas (23 pedidos, 9 vínculos, 6 entregadores, 0 arquivos) e as 9 contas. `supabase/scripts/remove_qa_data.sql` **não** foi usado.
- Retrato final idêntico ao inicial nos 27 campos comparados: políticas, índices, gatilhos, funções, colunas, RLS 52/52, 37 migrações, morge (loja, configurações, produtos, pedidos, membros, entregadores, arquivos, permissões), planos, direitos, 3 lojas, 4 contas, 0 contas de QA, 0 arquivos órfãos e `teste-basic-d2b941` inalterada. Verificação da morge repetida após a limpeza: sem alterações.
- PostHog continua desligado em produção até a Política de Privacidade e `docs/LGPD.md` serem atualizadas e a chave `VITE_POSTHOG_KEY` ser cadastrada (só em Production).

Evolução da engenharia de frontend, camada 2: base shadcn/ui (17/12/2026, branch `feat/ui-layer-2-shadcn` a partir de `main` em `7bf28b7`; **não publicado**; sem mudança em `supabase/`, migrações, RLS, planos, `morge` ou `teste-basic-d2b941`; PostHog continua desligado; Sonner (`notify.tsx`) e Motion (`motion.ts`, `motion.tsx`) intactos; sem dnd kit, webhooks ou n8n).
- **Pacotes** (versão fixa, 0 vulnerabilidades): `@radix-ui/react-dialog` 1.3.5, `@radix-ui/react-slot` 1.5.3, `class-variance-authority` 0.7.1, `clsx` 2.1.1. `components.json` (new-york, sem variáveis CSS: os tokens continuam os do `index.css`).
- **`cn`** único em `src/lib/utils.ts` (`clsx`, reexportado por `ui.tsx`). `tailwind-merge` foi testado e **descartado**: +9 KB gzip no bundle principal e 49 das 212 capturas mudaram (removia `leading-none` do logo, `h-5`, `rounded-card` dos esqueletos, `p-0` do IconButton). Variações ficam em `cva`.
- **Button** (`src/components/ui/button.tsx`): `buttonVariants` com `cva`, classes idênticas às de antes (teste unitário compara a string exata por variante); `asChild` (Radix Slot) para links com cara de botão: `ButtonLink` agora é `<Button asChild><Link/></Button>`.
- **Dialog, AlertDialog e Sheet (gaveta) com Radix** (`src/components/ui/dialog.tsx` + `src/components/dialogs.tsx`): `Modal`, `Drawer` e a confirmação (`confirmAction`, `role="alertdialog"`) mantêm a mesma API, os mesmos textos, rótulos e papéis e a mesma entrada do Motion, e ganham: fundo inerte e fora da árvore de acessibilidade, trava de rolagem robusta, foco preso, Esc fecha só o diálogo de cima, título e descrição ligados. Fechar continua imediato (o diálogo sai sem animação e o foco volta no mesmo ciclo). Avisos do Sonner continuam clicáveis com o modal aberto e "Fechar aviso" não fecha o modal.
  - Achado e corrigido: o Radix devolve o foco ao `Dialog.Trigger` (que não usamos) e o elemento de reserva era lido depois do fundo ficar inerte, então o foco ia para o `body`. Agora o diálogo guarda quem o abriu na primeira renderização e devolve o foco a ele.
  - Implementação num pedaço separado (`dialogs`, 13,7 KB gzip), pré-carregado quando o navegador fica ocioso. Com o Radix no pedaço principal seriam +23 KB.
- **Field no padrão FormControl** (`src/components/ui/field.tsx`): dica e erro saem de dentro do `<label>` e ficam ligados ao campo por `aria-describedby`; o erro marca `aria-invalid`; `FieldControl` (Slot) faz o mesmo para os campos de arquivo do Wizard. Antes a dica e o erro entravam no nome do campo; agora o nome é só o rótulo e o erro é anunciado como descrição (ex.: WhatsApp e troco no checkout da vitrine). Mesmo visual.
- **Não adotados** (conferidos um a um, sem ganho claro): `DropdownMenu` (o `Menu` só aparece na referência viva e já tem teclado completo; o Radix traria posicionamento flutuante sem tela que use), `Select`/`Checkbox` nativos (melhores no celular), `Switch` e `Tabs` (não existem no app; filtros usam `aria-pressed`), `AlertDialog` do Radix (bloquearia o clique fora que hoje cancela), `SegmentedControl` e tooltip.
- **Bundle** (gzip, build de produção): principal 172,54 → 173,74 KB (**+1,2 KB**); vitrine (`Storefront`) 13,15 → 13,15 KB; CSS 14,03 → 14,03 KB; novo pedaço `dialogs` 13,7 KB fora do caminho inicial.
- **Testes**:
  - unitários: `utils.test.ts` (`cn` igual ao antigo e sem mesclar classes, `buttonVariants`/`buttonClass` com as strings exatas, `isToastTarget`) e `field.test.ts` (dica e erro fora do rótulo, `aria-describedby`, `aria-invalid`, prioridade do que a tela passa, `Textarea`/`Select`/`FieldControl`, nada fora do `Field`) — **410/410** (34 arquivos);
  - Storybook: **111 histórias** (5 novas), 212/212 capturas iguais ao `main`, 0 erros e 0 requisições externas, diálogos 70/70 e estados/erro 32/32 (ver `docs/STORYBOOK.md`);
  - `ui.spec`/`e2e-ui` e `nav.spec`/`e2e-nav`: novas checagens de fundo isolado, aviso por cima do modal, confirmação empilhada (Esc fecha só ela e o foco volta ao botão), fundo acessível depois de fechar. Ajustes de teste por causa do Radix: elementos do fundo são guardados antes de abrir (com o diálogo aberto `getByRole` não os encontra), a trava de rolagem é lida pelo estilo calculado, o foco é lido um ciclo depois do fechamento e o clique fora espera ~300 ms (o Radix liga esse ouvinte alguns milissegundos depois de abrir); em `e2e-staff`, "Não entregue" espera o diálogo fechar antes de conferir a lista;
  - Supabase local (CLI 3.6.0, 37 migrações), build apontando para ele, `staff-invite` com Deno: Playwright completo 42 aprovados, 6 pulados, **602/602** verificações; `e2e-orders` **48/48**, `e2e-dispatch` **125/125**, `e2e-routes` **53/53**, `e2e-staff` **49/49**, `e2e-owner` com dados 38/39 — a única falha (barra de hoje no gráfico) acontece igual no build do `main` contra o mesmo banco local: a loja QA local não tem vendas, não é efeito desta camada (em produção, com dados, passou 39/39 na camada 1). `e2e-ui`/`e2e-nav` só leem o `.env.local` de produção; as versões Playwright deles passaram. Lojas e contas QA locais removidas.
- **Checagens**: `typecheck`, `typecheck:stories`, `test:e2e:types` sem erros; lint 0 erros (39 avisos, igual ao `main`); `npm run build` e `build-storybook` concluídos.
- Produção intocada: `main` continua em `7bf28b7`.

Publicação da Camada 2 (base shadcn/ui), 17/12/2026:
- Pré-checagem: árvore limpa; nenhuma mudança em `supabase/` entre `main` (`7bf28b7`) e o branch (`c8aeee5`); validação do branch já registrada acima (unitários 410/410, lint 0 erros, build, Storybook 111 histórias, Playwright local 602/602). Produção com 37 migrações (última `20261212193235`), RLS 52/52. Na Vercel continuam só as duas variáveis do Supabase: sem `VITE_POSTHOG_KEY`, a análise de uso segue desligada.
- Backup `pre-camada2-7bf28b7.bundle` (verificado) e baseline `pre-camada2-baseline.json` (fora do repositório). `main` e `fase-h-wip` avançados por fast-forward de `7bf28b7` para `c8aeee5`; deploy de produção `dpl_ADLifGR9XkVmJ6BAQf3Xoyemod5K` READY; ordenaapp.com.br servindo `index-C1i1ESsB.js` com o pedaço `dialogs`; `/entrar` 200. Navegando por `/`, `/entrar` e `/para-lojistas` em produção: 0 requisições para fora (nenhuma ao PostHog), nada do PostHog gravado no navegador, 0 erros.
- Validação em produção só com 4 lojas temporárias `qa-dsh-ep6`/`op6`/`rp6`/`dp6` (plano pro, marcadas como teste) e 9 contas `@ordena.test`:
  - Playwright (`npm run test:e2e` com `BASE_URL` de produção): 38 aprovados, 10 pulados (escritas que só rodam no Supabase local e parte da prévia de link), **545/545** verificações (eram 521: as checagens novas da camada 2 entraram);
  - bateria oficial: `e2e-ui` **70/70**, `e2e-nav` **180/180**, `e2e-orders` **48/48**, `e2e-staff` **49/49**, `e2e-owner` com dados **39/39**, `e2e-routes` **53/53**, `e2e-dispatch` **125/125**; verificação da morge: cardápio visível, nada em preparo, 0 escritas.
- Limpeza: inventário salvo em `qa-camada2-20261217.json` (fora do repositório); removidas, numa transação com travas (só lojas de teste com esses 4 slugs, nem morge nem `teste-basic-d2b941` na lista, nenhum membro externo, nenhuma conta QA em outra loja ou dona de outra loja), as 4 lojas (23 pedidos, 9 vínculos, 6 entregadores, 0 arquivos) e as 9 contas. `supabase/scripts/remove_qa_data.sql` **não** foi usado.
- Retrato final idêntico ao inicial nos 27 campos comparados: políticas, índices, gatilhos, funções, colunas, RLS 52/52, 37 migrações, morge (loja, configurações, produtos, pedidos, membros, entregadores, arquivos, permissões), planos, direitos, 3 lojas, 4 contas, 0 contas de QA, 0 arquivos órfãos e `teste-basic-d2b941` inalterada. Verificação da morge repetida após a limpeza: sem alterações.
- PostHog continua desligado em produção até a Política de Privacidade e `docs/LGPD.md` serem atualizadas e a chave `VITE_POSTHOG_KEY` ser cadastrada (só em Production).

Evolução da engenharia de frontend, camada 3: arrastar para reordenar com dnd kit (17/12/2026, branch `feat/ui-layer-3-dnd-kit` a partir de `main` em `0cc6752`; **não publicado**; sem mudança em `supabase/`, migrações (37), RLS, planos, `morge` ou `teste-basic-d2b941`; PostHog continua desligado; webhooks/n8n intocados; Sonner, Motion e a base shadcn mantidos — em `dialog.tsx` só entrou a regra do Esc abaixo).
- **Pacotes** (versão fixa, 0 vulnerabilidades): `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0, `@dnd-kit/utilities` 3.2.2.
- **Levantamento** dos pontos com ordem ou movimentação no app:
  - adotado: produtos dentro da categoria no Cardápio (RPC `reorder_products`, a mesma das setas), paradas de uma saída em montagem no Despacho (RPC `delivery_run_reorder`, ordem otimista) e revisão da saída no modal (estado local, gravado ao confirmar);
  - deixado de fora: categorias (cartões grandes com produtos dentro; arrastar exigiria listas aninhadas e segurar o cartão rolando a página; as setas bastam), mover pedidos entre saídas (o menu atual é mais certeiro no toque), mesas e zonas (não têm reordenação hoje; seria funcionalidade nova).
- **`SortableList`** (`src/components/ui/sortable.tsx`): só a alça arrasta (`touch-none` só nela, o resto da linha rola a tela), sensores de ponteiro (mouse, caneta e toque, a partir de 4 px) e de teclado (Espaço/Enter pega e solta, setas movem, Esc cancela), eixo vertical, instruções e anúncios em português numa região `aria-live` dentro da lista. Alça com `aria-roledescription="item arrastável"`, 32 × 44 px no toque. As setas "Mover … para cima/baixo" ficaram (alternativa de um passo; testes as usam). `data-testid`, papéis e textos existentes preservados.
- **Esc num diálogo**: com a alça pega, o `DialogContent` não fecha o modal no Esc (só o arraste é cancelado). A checagem fica em `drag-role.ts`, sem dependências, para o pedaço `dialogs` não carregar o dnd kit.
- **Celular (Cardápio)**: a primeira versão tirava 52 px do nome do produto no iPhone ("Cal ab…"); a alça passou a 32 px de largura e fica em cima da caixa de seleção abaixo de 640 px, e o nome voltou a aparecer inteiro.
- **Bundle** (gzip nível 9, build de produção): principal 173,74 → 173,75 KB (**+0,01**); vitrine (`Storefront`) 13,15 → 13,14 KB; CSS 14,03 → 14,10 KB; `Menu` +0,13 KB, `Dispatch` +0,27 KB, `dialogs` +0,04 KB; novo pedaço `sortable` 15,34 KB, pedido só pelo Cardápio e pelo Despacho.
- **Testes**:
  - unitários: `sortable.test.ts` (reordenação, anúncios e instruções em português, alça ativa) — **416/416** (35 arquivos);
  - Storybook: **116 histórias** (5 novas em `Kit de UI/Arrastar (dnd kit)`), `dnd-check` 38/38 (desktop e iPhone 13), varredura com 0 erros e 0 requisições externas, diálogos 70/70, 212/212 capturas iguais ao `main` (ver `docs/STORYBOOK.md`);
  - `e2e-dispatch`: revisão no modal por teclado (Esc mantém o modal e a ordem, ↑ + Espaço reordena, anúncio "pedido #… ficou na posição 2 de 3") e por mouse; no quadro, mouse e teclado gravam a ordem no servidor — **132/132** (eram 125);
  - `e2e-menu` (iPhone 13): alças com 44 px de altura e papel correto, toque real na alça grava a nova ordem no servidor, deslizar sobre o produto rola a tela sem reordenar, Esc cancela sem gravar, teclado grava, anúncio em português — **45/45**;
  - Supabase local (CLI 3.6.0, 37 migrações), build apontando para ele, `staff-invite` com Deno: Playwright completo 42 aprovados, 6 pulados, **602/602**; `e2e-orders` **48/48**, `e2e-staff` **49/49**, `e2e-routes` **53/53**, `e2e-owner` com dados 38/39 (a mesma falha local de sempre, "barra de hoje no gráfico": a loja QA local não tem vendas; igual no `main`). O `e2e-menu` rodou por uma cópia apontando para o banco local (o script lê o `.env.local` de produção). Lojas e contas QA locais removidas.
- **Checagens**: `typecheck`, `typecheck:stories`, `test:e2e:types` sem erros; lint 0 erros (39 avisos, igual ao `main`); `npm run build` e `build-storybook` concluídos.
- Produção intocada: `main` continua em `0cc6752`.

Publicação da Camada 3 (arrastar com dnd kit), 17/12/2026:
- Pré-checagem: retrato do banco igual ao da Camada 2 nos 27 campos (37 migrações, RLS 52/52, morge e `teste-basic-d2b941` com os mesmos hashes); bundle de backup `pre-camada3-0cc6752.bundle` e retrato `pre-camada3-baseline.json` (fora do repositório); Vercel sem `VITE_POSTHOG_KEY`.
- `main` (e `fase-h-wip`) avançaram por fast-forward de `0cc6752` para `68e437f`. Deploy de produção `dpl_C7w7tHqBraZQe1kEiiTUNPsjg9di` READY. Em ordenaapp.com.br: o bundle principal referencia os pedaços `sortable` e `drag-role`, a vitrine não carrega o dnd kit, 0 requisições externas, 0 PostHog, 0 erros.
- Validação em produção só com 4 lojas temporárias `qa-dsh-ep7`/`op7`/`rp7`/`dp7` (plano pro, marcadas como teste) e 10 contas `@ordena.test` (uma sem loja para o `e2e-menu`):
  - Playwright: 38 aprovados, 10 pulados, **545/545** verificações;
  - bateria oficial: `e2e-ui` **70/70**, `e2e-nav` **180/180**, `e2e-orders` **48/48**, `e2e-staff` **49/49**, `e2e-owner` com dados **39/39**, `e2e-routes` **53/53**, `e2e-dispatch` **132/132**, `e2e-menu` **45/45** (toque real na alça, rolagem sem arrastar, teclado e anúncio, gravando no servidor); verificação da morge: cardápio visível, nada em preparo, 0 escritas (repetida no fim).
  - Dois ajustes de teste, sem mudança no app: (1) `e2e-owner` tratava qualquer `role="status"` com `aria-live` dentro do `main` como "carregando", e a região de anúncios do arraste (`DndLiveRegion-*`, que fica na lista para funcionar dentro de diálogos) fica sempre na tela: o Cardápio com produtos dava 37/39. Agora essa região é ignorada; (2) em `e2e-dispatch`, o arraste com o mouse começava enquanto a tela ainda gravava a ação anterior (a lista fica desativada nesse intervalo, de propósito); com a latência de produção o arraste era ignorado. Os ajudantes de arraste agora esperam a alça ficar ativa, como o `click()` do Playwright faz. As duas rodadas foram repetidas em produção e passaram (39/39 e 132/132).
- Limpeza: inventário salvo em `qa-camada3-20261217.json` (fora do repositório). A loja que o `e2e-menu` cria (`qa-menu-p7`) nasce sem a marca de teste pelo `create_tenant`; por isso o `e2e-menu` rodou por último e essa loja foi removida logo em seguida, por ID exato (1 pedido, 5 produtos, 0 arquivos). Depois, numa transação com travas (só os 4 IDs de lojas de teste, nem morge nem `teste-basic-d2b941`, nenhum membro externo, nenhuma conta QA em outra loja ou dona de outra loja, nenhum arquivo), as 4 lojas (30 pedidos, 9 vínculos, 6 entregadores) e as 10 contas. `supabase/scripts/remove_qa_data.sql` **não** foi usado.
- Retrato final idêntico ao inicial nos 27 campos (37 migrações, RLS 52/52, morge, planos, direitos, 3 lojas, 4 contas, 0 contas de QA, 0 arquivos órfãos, `teste-basic-d2b941` inalterada).
- PostHog continua desligado em produção até a Política de Privacidade e `docs/LGPD.md` serem atualizadas e a chave `VITE_POSTHOG_KEY` ser cadastrada (só em Production).


Evolução da engenharia, camada 4: ponte segura de webhooks para o n8n (17/12/2026, branch `feat/layer-4-n8n-webhooks` a partir de `main` em `6244ae6`; **não publicado**; **desligada por padrão**; nenhuma URL ou segredo real configurado; sem mudança em `supabase/migrations/` (37), RLS 52/52, planos, `morge` ou `teste-basic-d2b941`; PostHog continua desligado; Sonner, Motion, shadcn e dnd kit intactos). Guia: `docs/N8N.md`.
- **Commit separado antes da ponte** (`1c33c7f`): `src/lib/analytics.ts` lia `import.meta.env` inteiro, e o bundle público levava as `VITE_VERCEL_*` (mensagem e autor do commit, repositório, IDs). Agora lê só `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST`, `MODE` e `STORYBOOK`; build com `VITE_VERCEL_*` falsas não embute nenhuma.
- **Arquitetura**: o app manda só um aviso (tipo + referência interna) para a Edge Function `n8n-bridge` do próprio Supabase; a função confere quem chamou, relê o fato no banco, monta o evento com lista fechada de campos, assina com HMAC-SHA256 (`X-Ordena-Signature: t=…,v1=…`) e faz POST ao n8n com prazo de 2,5 s, sem repetir. URL e segredo (`N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, opcionais `N8N_EVENTS`, `N8N_TIMEOUT_MS`) existem só como segredos da função. No app, só a chave `VITE_N8N_BRIDGE=on` (não é segredo); sem ela o código de envio nem entra no bundle.
- **Eventos**: `order.created` (vitrine: id, loja, tipo de entrega, forma de pagamento, soma das quantidades, data), `order.status_changed` (Fila e Cozinha: id, de, para, data), `staff.access_created` (Equipe: loja, papel, convite ou conta existente, data). Bloqueados: dados de cliente, valores, observações, tokens, link de convite, `#access_token`, dados da pessoa convidada. Nunca disparam: lojas de teste, testes unitários, Storybook, Playwright/robôs. Mesas, Despacho e Entregador ainda não emitem status.
- **Falhas**: chamada sem `await` depois do sucesso; função responde antes de falar com o n8n; erro ou timeout vira uma linha de log sem conteúdo; criação e avanço do pedido nunca dependem da ponte.
- **Testes**:
  - unitários: `n8n.test.ts` (15 testes: lista fechada, sem dados sensíveis, validação, configuração, HMAC, modo desligado sem `fetch`, timeout com `fetch` que nunca responde, bloqueio em teste/Storybook/robô/loja de teste, corpo do aviso) — **431/431** (36 arquivos);
  - integração local (Supabase CLI, função no Deno, receptor falso, segredo aleatório): desligada 1/1 (204, nada enviado), ligada **19/19** (assinatura confere, campos e valores lidos do banco, nada para loja `qa-`, token inválido, status sem login ou por outra conta, Equipe por outra conta), n8n lento 2/2 (prazo 500 ms: 202 em 524 ms, pedido gravado); dados locais removidos;
  - Storybook: build concluído, 116 histórias, 0 erros, 0 requisições externas, `dnd-check` 38/38, diálogos 70/70;
  - Supabase local, build apontando para ele: Playwright 42 aprovados, 6 pulados, **602/602**; `e2e-orders` **48/48**, `e2e-dispatch` **132/132**, `e2e-staff` **49/49**, `e2e-routes` **53/53**, `e2e-owner` com dados 38/39 (a falha local de sempre, "barra de hoje no gráfico": a loja QA local não tem vendas; igual no `main`); lojas e contas QA locais removidas.
- **Bundle** (gzip nível 9): desligada — principal 173,75 → 173,73 KB, vitrine 13,14 → 13,17, Fila 9,37 → 9,40, Cozinha 2,05 → 2,09, Equipe 8,12 → 8,15, novo pedaço `n8nBridge` 0,05 KB (função vazia), sem código de envio. Ligada — mais o pedaço `n8nBridgeSend` 0,51 KB. Varredura dos dois builds (com `N8N_*`, `VITE_N8N_WEBHOOK_URL` e `VITE_VERCEL_*` falsos no ambiente): 0 ocorrências da URL, do segredo ou do cabeçalho de assinatura.
- **Checagens**: `typecheck`, `typecheck:stories`, `test:e2e:types`, `deno check` (n8n-bridge, staff-invite) sem erros; lint 0 erros (39 avisos, igual ao `main`); `npm run build` e `build-storybook` concluídos.
- Produção intocada: `main` continua em `6244ae6`. Antes de ligar: Política de Privacidade e `docs/LGPD.md` citando o n8n.

Publicação da Camada 4 (ponte n8n, desligada) e da limpeza do analytics, 18/12/2026:
- Pré-checagem: retrato do banco igual ao da Camada 3 nos 27 campos (37 migrações, RLS 52/52, morge e `teste-basic-d2b941` com os mesmos hashes); bundle de backup `pre-camada4-6244ae6.bundle` e retrato `pre-camada4-baseline.json` (fora do repositório); Vercel só com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (sem `VITE_POSTHOG_KEY` e sem `VITE_N8N_BRIDGE`).
- `main` (e `fase-h-wip`) avançaram por fast-forward de `6244ae6` para `1abb992`. Deploy de produção `dpl_7hz8NEv3t6zPtFVJTsLGHcwMGhgb` READY. A Edge Function `n8n-bridge` **não** foi implantada e nenhum segredo `N8N_*` foi cadastrado.
- Bundle publicado (98 arquivos baixados de ordenaapp.com.br, seguindo todos os pedaços): 0 ocorrências de `VITE_VERCEL`, `VERCEL_GIT`, SHA ou mensagem do commit, nome do repositório, `N8N_*`, `X-Ordena-Signature`, `webhook/`, `n8n-bridge`, `n8nBridgeSend`, `phc_`, `service_role`. O pedaço `n8nBridge` tem 32 bytes (`function e(e,t){}`). As únicas menções a `posthog` estão no carregador sob demanda (só roda com chave) e `sb_secret_` aparece só na checagem de prefixo do supabase-js. No navegador (5 páginas, desktop e celular): requisições só para `ordenaapp.com.br` e o Supabase do projeto, 0 erros, 0 chamadas à ponte (o único arquivo com "n8n" baixado é o próprio pedaço vazio).
- Validação em produção só com 4 lojas temporárias `qa-dsh-ep8`/`op8`/`rp8`/`dp8` (plano pro, marcadas como teste) e 10 contas `@ordena.test`:
  - bateria oficial: `e2e-ui` **70/70**, `e2e-nav` **180/180**, `e2e-orders` **48/48**, `e2e-staff` **49/49**, `e2e-owner` com dados **39/39**, `e2e-routes` **53/53**, `e2e-menu` **45/45**, `e2e-dispatch` **132/132** na segunda rodada (a primeira parou em "arrastar no quadro com o mouse", a mesma oscilação de tempo vista na Camada 3; a repetição passou inteira);
  - Playwright: 36 aprovados, 10 pulados, 2 falharam, 522/525 verificações. As 2 falhas (`link-preview`) e o `morge-check` dependem da vitrine da morge, que está indisponível por regra de negócio (abaixo), não pelo deploy. A prévia do link foi conferida numa loja QA ativa: título, `og:title`, `og:url` e `og:image` corretos, com `noindex` por ser loja de teste.
- **Morge indisponível desde 18/12 00:00 UTC**: o teste grátis terminou em 17/12 às 23:46 UTC e a rotina diária marcou a assinatura como `expired`; `get_storefront('morge')` devolve vazio no próprio banco e a vitrine mostra "Loja não encontrada ou indisponível". Nada foi alterado na loja nem na assinatura (decisão do proprietário). Os dados da morge (loja, configurações, produtos, pedidos, membros, entregadores, arquivos, permissões) seguem com os mesmos hashes.
- Limpeza: inventário salvo em `qa-camada4-20261218.json` (fora do repositório). A loja do `e2e-menu` (`qa-menu-p8`, criada sem a marca de teste) foi removida logo após o `e2e-menu`, por ID exato (1 pedido, 5 produtos, 0 arquivos). Depois, numa transação com travas, as 4 lojas (30 pedidos, 9 vínculos, 6 entregadores, 0 arquivos) e as 10 contas. `supabase/scripts/remove_qa_data.sql` **não** foi usado.
- Retrato final idêntico ao inicial nos 27 campos (37 migrações, RLS 52/52, morge, planos, direitos, 3 lojas, 4 contas, 0 contas de QA, 0 arquivos órfãos, `teste-basic-d2b941` inalterada).
- PostHog e ponte n8n continuam desligados em produção. Antes de ligar qualquer um: Política de Privacidade e `docs/LGPD.md`.


Publicação da Política de Privacidade e da LGPD para PostHog e n8n, 18/12/2026:
- Branch `docs/lgpd-posthog-n8n`, commit `9dd8a34`, aprovado pelo proprietário. O texto inclui o prazo de 12 meses.
- Arquivos alterados: `src/pages/Legal.tsx` (seções 2, 3, 4, 5, 6 e 8; Privacidade atualizada em 18/12, Termos em 8/12) e `docs/LGPD.md` (seção 5).
- `main` (e `fase-h-wip`) avançaram por fast-forward de `fc83a8c` para `9dd8a34`. Deploy de produção `dpl_3eT8ufKMyAuqAGSEN65GRraQxyfL` READY.
- A página publicada foi conferida e a varredura do bundle ficou limpa.
- PostHog e a ponte n8n continuam **desligados**: sem `VITE_POSTHOG_KEY`, sem `VITE_N8N_BRIDGE`, sem `N8N_WEBHOOK_URL` e sem `N8N_WEBHOOK_SECRET`.

ORDENA Insight (Radar da operação), 18/12/2026:
- **Branch e escopo.** Branch `feat/ordena-insight`, a partir de `main` em `9dd8a34`. **Não publicado.**
  - Sem tabela, migração, RPC, Edge Function, IA ou dependência nova.
  - `supabase/` intocado: 37 migrações, RLS 52/52. Planos, `morge` (mantida expirada) e `teste-basic-d2b941` intocados.
  - PostHog e n8n continuam desligados.
  - Guia: `docs/INSIGHT.md`.
- **O que faz.**
  - Tela **ORDENA Insight** (`/app/:slug/insight`, menu Operação, exige `dashboard.view`), com:
    - indicadores: pedidos atrasados, indisponíveis agora, cadastro incompleto e faturamento de hoje;
    - alertas do Radar em 3 níveis: prioridade alta, atenção e sugestão;
    - lista de pedidos atrasados, com "Abrir" (`/pedidos?pedido=<id>`, que abre a janela do pedido);
    - produtos com atenção: sem preço, sem descrição, sem foto, esgotado hoje, sem estoque ou desativado; "Editar" (`/cardapio?produto=<id>`) aparece só com `products.edit`;
    - resumo de hoje: recebidos, concluídos, faturamento registrado e mais vendido (só com 3 pedidos válidos ou mais).
  - No Início, um cartão compacto "ORDENA Radar" mostra só os 3 primeiros alertas, sem repetir os números do dia.
- **Mesmas regras de antes.** Não há regra de negócio nova:
  - atraso: `orderTiming`/`estimateFor` da fila de Pedidos;
  - faturamento: `summarize()` do Resumo do dia, que confere com `dashboard_summary`;
  - preço: o que a vitrine mostra;
  - estoque: só com o recurso `inventory_management`, como no servidor.
- **Segurança.**
  - Consultas filtradas por `tenant_id` e protegidas pela RLS existente.
  - O bloco de pedidos exige `orders.view` e o de produtos exige `products.view`, as duas com o recurso do plano (`t.can`).
  - Tempo real só em `orders` da própria loja.
  - Um link `?pedido=` com id de outra loja não abre nada.
- **Atualização sem recarregar.**
  - Pedidos: Realtime, com espera de 0,8 s.
  - Relógio: a cada 30 s.
  - Produtos: a cada 60 s e ao voltar para a aba.
  - Botão "Atualizar".
- **Mudanças em telas existentes, só para os links diretos.**
  - Pedidos: `?pedido=` abre a janela do pedido.
  - Cardápio: `?produto=` abre a edição.
  - Nas duas telas, o parâmetro sai da URL depois. Nada mais foi alterado.
- **Testes.**
  - Unitários:
    - `radar.test.ts`: 15 testes;
    - total: **446/446** (37 arquivos).
  - Checagens:
    - `typecheck`, `typecheck:stories` e `test:e2e:types` sem erros;
    - lint com 0 erros e 39 avisos, igual ao `main`: nenhum aviso novo, conferido arquivo por arquivo;
    - `build` e `build-storybook` concluídos; nova história "Telas/ORDENA Radar".
  - Bundle (gzip):
    - principal: 179,93 → 180,25 KB;
    - Início: 1,47 → 1,76 KB;
    - novos pedaços: `Insight` (3,33 KB) e `useRadar` (4,81 KB), carregados só no painel.
  - E2E novo, `scripts/e2e-insight.mjs`: **43/43** no Supabase local. Cobre:
    - indicadores e alertas;
    - produto completo fora da lista;
    - resumo conferido com o servidor;
    - "Editar" e "Abrir";
    - tempo real sem recarregar;
    - atrasados só em aberto;
    - cartão do Início;
    - permissões: o perfil "só pedidos" não vê produtos; a cozinha não vê o menu nem a tela;
    - isolamento: outra loja não vê nada, inclusive pelo banco e por link direto;
    - 0 erros de JavaScript.
  - Bateria local completa, com o build apontando para o Supabase local:
    - Playwright: 42 aprovados, 6 pulados, **602/602**;
    - `e2e-orders` **48/48**, `e2e-dispatch` **132/132**, `e2e-staff` **49/49**, `e2e-routes` **53/53**, `e2e-nav` **180/180**, `e2e-ui` **70/70**, `e2e-menu` **45/45**;
    - `e2e-owner` com dados: 38/39, a falha local de sempre ("barra de hoje no gráfico", porque a loja QA local não tem vendas);
    - lojas e contas QA locais removidas (0 restantes).
  - **Nota:** `e2e-nav`, `e2e-ui` e `e2e-menu` leem só o `.env.local`, que aponta para produção. Na primeira tentativa local, eles tentaram entrar em produção com contas QA locais. O login foi recusado e nada foi gravado. A rodada válida usou cópias temporárias apontadas para o Supabase local, apagadas em seguida.
- **Produção intocada:** `main` continua em `9dd8a34`.

Publicação do ORDENA Insight, 18/12/2026:
- **Pré-checagem.**
  - Retrato do banco salvo nos 27 campos: 37 migrações, RLS 52/52, morge e `teste-basic-d2b941` com os mesmos hashes da Camada 4.
  - Backup em `pre-insight-9dd8a34.bundle` e `pre-insight-baseline.json` (fora do repositório).
  - `supabase/` sem nenhuma diferença entre `9dd8a34` e `bc0d11b`.
  - Vercel só com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`. Sem `VITE_POSTHOG_KEY`, sem `VITE_N8N_BRIDGE` e sem segredos `N8N_*`.
- **Publicação.** `main` (e `fase-h-wip`) avançaram por fast-forward de `9dd8a34` para `bc0d11b`. Deploy de produção `dpl_C9SYae7hmbL8WvKwsDnXsY8C5aTD` READY, servindo ordenaapp.com.br.
- **Checagem em produção, só leitura.** Nenhum dado de teste foi gravado; nenhuma loja ou conta de QA foi criada.
  - Bundle publicado: 102 arquivos baixados seguindo todos os pedaços. Os pedaços `Insight`, `useRadar` e o novo `Dashboard` estão presentes.
  - Varredura do bundle: 0 ocorrências de `VITE_VERCEL`, `VERCEL_GIT`, SHA ou mensagem do commit, nome do repositório, `N8N_*`, `X-Ordena-Signature`, `n8n-bridge`, `n8nBridgeSend`, `phc_` e `service_role`.
    - `posthog` aparece só no carregador sob demanda, que só roda com chave.
    - `sb_secret` aparece só na checagem de prefixo do supabase-js.
    - O pedaço `n8nBridge` continua com 32 bytes (função vazia).
  - Navegador (6 páginas, desktop e celular, incluindo `/app/morge/insight` sem login):
    - requisições só para `ordenaapp.com.br` e o Supabase do projeto;
    - 0 erros de JavaScript;
    - 0 chamadas à ponte n8n: o único endereço com "n8n" é o download do pedaço vazio;
    - sem login, `/app/…/insight` leva a `/entrar` sem nenhuma consulta ao banco.
  - A validação funcional com dados (E2E 43/43 e bateria completa) foi feita no Supabase local, antes da publicação. Em produção, por decisão do proprietário, não foram usadas lojas de teste.
- **Retrato final** idêntico ao inicial nos 27 campos: 37 migrações, RLS 52/52, morge (continua expirada), planos, direitos, 3 lojas, 4 contas, 0 contas de QA, 0 arquivos órfãos e `teste-basic-d2b941` inalterada.
- PostHog e a ponte n8n continuam desligados.

CONNECT CRM, 18/12/2026 (branch `feat/connect-crm`, **não publicado**):
- **Escopo:** módulo nativo de relacionamento, só nos planos PRO e MASTER. Usa o recurso `crm`, que já existia com BASIC desligado. Nenhum plano, preço ou direito mudou. Detalhes em `CONNECT_CRM.md`.
- **Banco:** migração 0038, aditiva, aplicada **só no Supabase local**.
  - Tabelas `crm_campaigns` e `crm_settings` com RLS.
  - Coluna `customers.birth_date`; colunas e tipos novos em `customer_interactions`.
  - Permissões `crm.history`, `crm.campaigns`, `crm.settings` e `crm.export` (gerentes recebem as quatro, menos a morge).
  - 7 RPCs `crm_*` e 4 funções privadas.
  - Nenhum objeto existente mudou.
- **Telas:** 9 seções e o perfil do cliente, em `src/pages/app/crm/`. A antiga `pages/app/Crm.tsx` foi removida; o menu passou a se chamar "CONNECT CRM".
- **Regras:** em `src/lib/crm.ts`:
  - telefone normalizado (DDI e DDD) e duplicado parecido (com ou sem o 9);
  - os sete segmentos e as categorias VIP;
  - aniversários (29/02 cai em 28/02);
  - variáveis de mensagem, públicos, períodos no fuso da loja e CSV seguro.
- **Integrações reaproveitadas:** clientes do `place_order`, cupons e validação do checkout, `erase_customer` (exclusão LGPD no perfil), `audit_logs` e `wa.me` manual.
- **Correção durante os testes:** `crm_save_customer` falhava ao registrar os campos alterados (concatenar texto em `text[]`). Trocado por `array_append`; o E2E cobre o caso.
- **Validação local:**
  - typecheck, `typecheck:stories` e `test:e2e:types` limpos;
  - lint com 39 avisos (igual ao `main`);
  - vitest 463/463;
  - `test:db` ALL OK (948 asserções, com a 0038 aplicada do zero);
  - build ok (pedaço `crm` com 84 KB, 24 KB gzip).
- **E2E `e2e-crm.mjs`:** 82/82 contra o Supabase local, com pedidos reais via `place_order` e datas de pedidos de QA recuadas no banco local.
- **Bateria local sem regressão:**
  - Playwright 602/602;
  - orders 48/48, dispatch 132/132, staff 49/49, routes 53/53;
  - owner 38/39 (a falha conhecida "barra de hoje no gráfico", igual ao `main`);
  - nav 180/180, ui 70/70, menu 45/45 (cópias temporárias apontadas para o local, apagadas depois).
  - `e2e-owner` passou a procurar o título "CONNECT CRM".
- **Limpeza:** lojas e contas de QA locais removidas (0 restantes).
- **Produção:** nesta etapa, intocada (`main` em `c44aa00`, 37 migrações). Ver a publicação abaixo.

Publicação do CONNECT CRM, 18/12/2026:
- **Ajuste antes de aplicar.** A primeira versão da 0038 daria as 4 permissões novas também ao papel "gerente" da `teste-basic-d2b941`. A migração passou a ignorar lojas de teste (`is_test`), além da morge: só a loja real `morgr` recebeu as permissões (58 → 62). `test:db` repetido: ALL OK.
- **Pré-checagem.**
  - Retrato do banco salvo em 31 campos: os 27 de antes, mais as permissões da `teste-basic`, planos e versões completos e as permissões da `morgr`. Valores: 37 migrações, RLS 52/52.
  - Backup em `pre-crm-c44aa00.bundle` e `pre-crm-baseline.json` (fora do repositório).
  - Vercel só com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
- **Banco.** 0038 aplicada em produção (versão `20261218030134`).
  - Agora: 38 migrações, RLS 54/54 (as duas tabelas novas com RLS) e 117 políticas (7 novas).
  - Objetos antigos com os mesmos hashes de antes: 110 políticas, 93 gatilhos, 210 funções, 168 índices e 524 colunas.
  - Nenhum dado de cliente ou interação foi alterado.
  - Advisor de segurança: as RPCs `crm_*` aparecem só no aviso genérico de funções `security definer` liberadas para usuário logado (com checagem interna, como as demais); nenhuma liberada para `anon`.
- **Publicação.** `main`, `fase-h-wip` e `feat/connect-crm` avançaram por fast-forward de `c44aa00` para `acf06e4`. Esse commit é o `f1edd1a` mais dois commits: o ajuste `is_test` e o comentário da migração. Deploy de produção `dpl_EQj9Eh2yfWVR4b5wgEDaXhBLUnND` READY, servindo ordenaapp.com.br.
- **Checagem em produção, só leitura.** Nenhum dado de teste foi gravado; nenhuma loja ou conta de QA foi criada.
  - Bundle: 103 arquivos, com o pedaço `crm` presente.
    - 0 ocorrências de SHA, mensagem do commit, repositório, `VITE_VERCEL`, `N8N_*`, `n8n-bridge`, `phc_` e `service_role`.
    - `posthog` só no carregador sob demanda; `sb_secret` só na checagem de prefixo do supabase-js; `n8nBridge` com 32 bytes.
  - Navegador (8 páginas, desktop e celular): só `ordenaapp.com.br` e o Supabase do projeto, 0 erros de JavaScript. `/app/morge/crm` sem login vai para `/entrar` sem nenhuma consulta ao banco.
- **Retrato final.** Mesmos hashes de antes em:
  - morge (continua expirada, com as mesmas permissões);
  - `teste-basic-d2b941` (loja e permissões);
  - planos, preços, versões e direitos (`crm`: BASIC desligado, PRO e MASTER ligados);
  - 3 lojas, 4 contas, 0 contas de QA, 0 campanhas e 0 critérios gravados.
- **ORDENA Insight** continua liberado em todos os planos. PostHog e a ponte n8n continuam desligados.

## Som de novo pedido (branch `feat/new-order-sound`), 18/12/2026 — local, não publicado
- **O que mudou.** A fila de Pedidos ganhou a janela "Som de novo pedido", aberta pelo botão de alto-falante. O mesmo bloco aparece em Configurações. Detalhes em `docs/NEW_ORDER_SOUND.md`.
  - **Toque:** Suave, Cozinha, Duplo (padrão) ou Urgente, gerados pelo navegador, sem arquivo.
  - **Ao receber pedido:** Desligado, 1x, 2x, 3x ou Repetir até aceitar (padrão).
  - **"Testar som":** toca o toque escolhido e libera o som do navegador.
  - **Preferência:** fica salva por aparelho.
- **Sem toque duplicado.**
  - Cada pedido é anunciado conforme a repetição escolhida.
  - Eventos repetidos do tempo real, pedido saindo da lista, recarga da página e outras abas não tocam de novo.
  - Uma trava curta no localStorage garante que só uma aba toque.
- **Compatibilidade.**
  - O evento `ordena:alert-sound` continua sendo emitido, inclusive com `played:false` quando o som está bloqueado.
  - A preferência antiga `ordena:alerta-som = off` vira "Desligado" e a chave é removida.
- **Fora do escopo.** A Cozinha continua sem som. Nenhuma mudança em `supabase/`, banco, planos, preços, dependências ou morge.
- **Testes locais.**
  - vitest 479/479 (16 novos no alerta), `tsc` limpo e ESLint com os mesmos 39 avisos.
  - E2E novo `e2e-sound` 26/26, rodado em duas lojas novas.
  - Playwright 602/602.
  - orders 48/48 (inclui o aviso sonoro de antes), dispatch 132/132, staff 49/49, routes 53/53.
  - owner 38/39 (a falha conhecida "barra de hoje no gráfico").
  - nav 180/180, ui 70/70, menu 45/45.
- **Limpeza.** Lojas e contas de QA locais removidas (0 restantes).

Publicação do Som de novo pedido, 18/12/2026:
- **Pré-checagem.**
  - Retrato do banco em 31 campos: 38 migrações (última `20261218030134`), RLS 54/54, 117 políticas.
  - Backup em `pre-som-e56dbea.bundle` e `pre-som-baseline.json` (fora do repositório).
  - Vercel só com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
  - Nenhum arquivo de `supabase/` mudou entre `e56dbea` e `bf707f9`.
- **Publicação.** `main` e `fase-h-wip` avançaram por fast-forward de `e56dbea` para `bf707f9`. Deploy `dpl_DPns1KNsR4xAmuBpXYqBaNy3WxrM` READY, servindo www.ordenaapp.com.br.
- **Checagem em produção, só leitura.** Nenhum dado gravado, nenhuma loja ou conta de QA criada.
  - Bundle: 104 arquivos, com o pedaço `OrderSound` presente (o bloco é carregado por Pedidos e Configurações).
    - 0 ocorrências de SHA, mensagem do commit, repositório, `VITE_VERCEL`, `N8N_*`, `n8n-bridge`, `phc_` e `service_role`.
    - `posthog` só no carregador sob demanda; `sb_secret` só na checagem de prefixo do supabase-js; `n8nBridge` com 32 bytes, sem efeito.
  - Navegador (7 páginas, computador e celular): só `ordenaapp.com.br` e o Supabase do projeto, 0 erros de JavaScript.
    - `/app/morge/pedidos` e `/app/morge/configuracoes` sem login vão para `/entrar` sem nenhuma consulta ao banco.
    - As 2 "chamadas da ponte" são o download do arquivo estático `n8nBridge` de 32 bytes, que não faz nada.
- **Retrato final.** Os 31 campos ficaram idênticos aos de antes:
  - morge (expirada) e `teste-basic-d2b941`;
  - planos, preços, versões e direitos;
  - 3 lojas, 4 contas, 0 contas de QA.
- **Mantido.** PostHog e a ponte n8n continuam desligados, sem chaves novas. O ORDENA Insight continua liberado em todos os planos.

## Programa de pontos (branch `feat/loyalty-points`), 18/12/2026 — publicado
- **O que mudou.** O CONNECT CRM ganhou a seção **Pontos**, o card de pontos no perfil do cliente e um card em Configurações. Detalhes em `docs/LOYALTY_POINTS.md`.
  - Pedido entregue rende pontos (regra da loja: pontos por R$ 1 e pedido mínimo), sem duplicar, com estorno se deixar de ser entregue.
  - Resgate por cupom de uso único `PTS-` (desconto em R$, em % ou entrega grátis) ou brinde no balcão. Desfazer resgate e ajuste manual com motivo.
  - Só PRO e MASTER, pelo recurso `crm`. Começa desligado em cada loja.
- **Banco.** Migração `0039` aditiva: 3 tabelas com RLS desde a criação (só leitura), gatilho em `orders`, 7 funções públicas e 4 permissões `loyalty.*`.
  - Permissões dadas ao modelo do gerente e ao papel "gerente" das lojas existentes, menos a morge e as lojas `is_test` (como `teste-basic-d2b941`).
  - **Desvio do plano:** o atendente não recebeu `loyalty.view`/`loyalty.redeem`, porque não tem `crm.view` e não chega ao CRM.
- **Sem mudança** em planos, preços, versões, direitos, dependências, morge ou funções e políticas existentes. PostHog e n8n continuam desligados.
- **Testes locais.**
  - `test:db` ALL OK (1028 asserções, 80 novas); vitest 489/489 (10 novos); `tsc` limpo; ESLint com os mesmos 39 avisos.
  - E2E novo `e2e-loyalty` 35/35. E2E do CRM 82/82 (agora conta 10 seções).
- **Limites da v1:** sem vitrine, sem crédito retroativo, pontos não expiram, cupom não fica preso ao cliente.
- **Bateria completa (local, sem regressão).** Playwright 602/602; orders 48/48, dispatch 132/132, staff 49/49, routes 53/53; owner 38/39 (a falha conhecida "barra de hoje no gráfico"); nav 180/180, ui 70/70, menu 45/45.
- **Ajustes depois da primeira rodada.**
  - A validade do cupom passou a terminar às 23:59:59 no fuso da loja (antes seria o fim do dia em UTC, 20:59 em Brasília). Nova asserção no `test:db`.
  - "Salvar regra" mostra "Regra salva"; a chave continua mostrando "ligado"/"desligado".
  - No extrato do perfil, os pontos ficam sempre à direita, mesmo em linhas com código de cupom.
- **Limpeza.** Lojas e contas de QA locais removidas (0 restantes).

Publicação do Programa de pontos, 18/12/2026:
- **Pré-checagem.**
  - Retrato do banco em 31 campos idêntico ao final da publicação anterior: 38 migrações, RLS 54/54, 117 políticas.
  - Backup em `pre-pontos-34d93ea.bundle` e `pre-pontos-baseline.json` (fora do repositório).
  - Vercel só com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
- **Banco.** Migração 0039 aplicada em produção, registrada como versão `20261218151444` (o arquivo local mantém o nome `20261219010000_…`, como na 0038).
  - Agora são 39 migrações, RLS 57/57 e 120 políticas.
  - Só entraram objetos novos: 3 tabelas, 3 políticas, 16 índices, 5 gatilhos e 10 funções. Sem eles, políticas, índices, gatilhos, funções e colunas têm o mesmo hash de antes.
  - Permissões `loyalty.*`: 4 no gerente da morgr; 0 na morge e na `teste-basic-d2b941`. As permissões que já existiam na morgr ficaram iguais.
  - Nenhuma linha gravada nas tabelas de pontos, nenhum cupom `PTS-`.
- **Publicação.** `main` e `fase-h-wip` avançaram por fast-forward de `34d93ea` para `a2756e5`. Deploy `dpl_8fZLKVajZKAvyuCXFWVDa1Rn6BYh` READY, servindo www.ordenaapp.com.br.
- **Checagem em produção, só leitura.** Nenhum dado gravado, nenhuma loja ou conta de QA criada.
  - Bundle: 107 arquivos, com os pedaços `Loyalty` e `crm` chamando as funções novas.
    - 0 ocorrências de SHA, mensagem do commit, repositório, `VITE_VERCEL`, `N8N_*`, `n8n-bridge`, `phc_` e `service_role`.
    - `posthog` só no carregador sob demanda; `sb_secret` só na checagem de prefixo do supabase-js; `n8nBridge` com 32 bytes, sem efeito.
  - Navegador (7 páginas, computador e celular): só `ordenaapp.com.br` e o Supabase do projeto, 0 erros de JavaScript. `/app/morge/crm/pontos` e `/app/morge/configuracoes` sem login vão para `/entrar`.
  - API pública sem login: `loyalty_overview` e as 3 tabelas recusadas (401, permissão negada).
- **Retrato final.** morge (expirada), `teste-basic-d2b941`, planos, preços, versões e direitos idênticos; 3 lojas, 4 contas, 0 contas de QA. Salvo em `post-pontos-final.json`.
- **Mantido.** PostHog e a ponte n8n continuam desligados, sem chaves novas. O ORDENA Insight continua liberado em todos os planos.

## E-mails em português com a logo (branch `feat/emails-ptbr`), 18/12/2026 — publicado (falta o passo do painel)
- **Levantamento.** Os e-mails vêm só do Supabase Auth: confirmação de cadastro, convite da equipe (`staff-invite`) e redefinição de senha, mais link de acesso, troca de e-mail e reautenticação, que o app não usa hoje. Não havia template no repositório; os textos e o nome do remetente ficam no painel. Nenhuma grafia "Odena"/"Rezend" no código: o nome antigo está no **Sender name** do SMTP, no painel.
- **O que mudou.** Detalhes e guia do painel em `docs/EMAILS.md`.
  - 6 templates em português do Brasil, assinatura "Equipe Ordena", gerados de `src/lib/emailTemplates.ts` em `supabase/templates/` e ligados ao Supabase local no `config.toml`.
  - Logo oficial em PNG: `public/email/ordena-logo-email.png` (320×71, exibida em 160×35, com `alt`), publicada em `https://ordenaapp.com.br/email/ordena-logo-email.png`.
  - Remetente "Ordena" e templates de produção: passo do proprietário no painel, conforme o guia.
- **Sem mudança** em banco, migrações, planos, preços, morge, `teste-basic-d2b941` ou código do app.
- **Testes locais.** vitest 494/494 (5 novos), `tsc` limpo, ESLint com os mesmos 39 avisos, build com a logo em `dist/email/`, `test:db` ALL OK. E2E novo `e2e-emails` 55/55 (os 6 e-mails disparados pelo Auth local e lidos no Mailpit), com as contas de teste apagadas.
- **Pendente:** depois de publicar e colar os templates, fazer o teste real de entrega (o SMTP já registrou erro 535 no Titan).

Publicação dos e-mails, 18/12/2026:
- **Pré-checagem.** Retrato do banco em 31 campos idêntico ao final da publicação dos pontos (39 migrações, RLS 57/57, 120 políticas). Backup em `pre-emails-f220db9.bundle` e `pre-emails-baseline.json`. Vercel só com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`. Nenhum arquivo de migração, função ou teste do banco mudou.
- **Publicação.** `main` e `fase-h-wip` avançaram por fast-forward de `f220db9` para `39de24f`. Deploy `dpl_23iyVykVEdeemvU3UjJpTKmECZbb` READY, servindo www.ordenaapp.com.br.
- **Logo.** `https://ordenaapp.com.br/email/ordena-logo-email.png` responde 200 `image/png` (5807 bytes, idêntica ao arquivo do repositório). Antes do deploy o mesmo endereço respondia 200 com a página do app (`text/html`), por isso a checagem confere o tipo e os bytes.
- **Checagem em produção, só leitura.** Bundle com 107 arquivos e a mesma varredura das publicações anteriores (0 SHA, repositório, `N8N_*`, `phc_`, `service_role`; `n8nBridge` com 32 bytes). Os templates não entram no app. Navegador (6 páginas, computador e celular): só `ordenaapp.com.br` e o Supabase do projeto, 0 erros de JavaScript.
- **Retrato final.** Os 31 campos ficaram idênticos (`post-emails-final.json`): morge, `teste-basic-d2b941`, planos, preços, versões e direitos. PostHog e n8n desligados; ORDENA Insight liberado em todos os planos.
- **Falta (proprietário):** Sender name "Ordena" e os 6 templates no painel do Supabase Auth, depois o teste real por "Recuperar senha" (guia em `docs/EMAILS.md`).


## Contas a pagar (branch `feat/accounts-payable`), 18/12/2026 — publicado em 19/12/2026
- **O que mudou.** Tela nova **Financeiro & Relatórios › Contas a pagar** para todos os planos (BASIC, PRO e MASTER), pelo recurso `financial_management`, que já está nos três. Detalhes em `docs/ACCOUNTS_PAYABLE.md`.
  - **Despesas recorrentes:** luz, água, aluguel, internet, gás, telefone, fornecedor, impostos, manutenção e outros, com repetição única, semanal, quinzenal, mensal ou anual. O banco gera os vencimentos dos próximos 60 dias, um por regra e competência (índice único), então nada se repete.
  - **Equipe por cargo:** Entregador, Cozinheiro(a), Atendente, Gerente e Garçom. Garçom é só cargo de pagamento, sem papel de acesso novo.
    - Quem recebe vem do membro ou do entregador já cadastrado, sem duplicar; só quem não tem cadastro entra pelo nome.
    - Não guardamos documento nem dados bancários.
  - **Baixa:** cria uma despesa confirmada em `financial_transactions`. **Reabrir** cancela essa despesa, sem apagar. Também é possível ajustar o valor do mês e cancelar uma conta.
  - **Lembretes só no app:** número no menu, aviso no Início (com os pagamentos da equipe) e um aviso por dia, todos no fuso da loja. Sem e-mail ou WhatsApp; o n8n continua desligado.
- **Banco.** Migração `0040` aditiva: 3 tabelas com RLS desde a criação (só leitura), 8 funções públicas e 6 privadas, 3 permissões `payables.*` (separadas de `financial.*`) e a tarefa diária `ordena_payables_generate` no pg_cron.
  - Permissões dadas ao modelo do gerente e ao papel "gerente" das lojas existentes, menos a morge e as lojas `is_test` (como `teste-basic-d2b941`).
  - `payables_reminders` é `stable` e vai por GET: navegar pelo painel não grava nada.
- **Sem mudança** em planos, preços, versões, direitos, dependências, morge, `teste-basic-d2b941` ou funções e políticas existentes. O ORDENA Insight continua liberado em todos os planos; PostHog e n8n continuam desligados.
- **Testes locais.**
  - `test:db` ALL OK (1115 asserções, 87 novas); vitest 507/507 (13 novos); `tsc` limpo; ESLint com os mesmos 39 avisos.
  - E2E novo `e2e-payables` 43/43 (rodado 3 vezes). Capturas em `ordena-backups/capturas-contas-a-pagar/`.
- **Bateria completa (local, sem regressão).** Playwright 602/602; orders 48/48, dispatch 132/132, staff 49/49, routes 53/53; owner 38/39 (a falha conhecida "barra de hoje no gráfico"); nav 180/180, ui 70/70, menu 45/45; CRM 82/82.
  - **Ajuste da primeira rodada:** a 1ª versão dos lembretes gerava contas a cada tela (POST), o que quebrou as checagens "nenhuma escrita" em 24 testes do Playwright e 7 do nav/ui. A geração saiu dos lembretes e ficou ao salvar a regra, ao abrir a tela e na rotina diária.
  - A seção "Próximos vencimentos" passou a mostrar 60 dias, porque a próxima conta mensal pode cair em 31 dias. O resumo continua mostrando "Próximos 30 dias".
- **Limpeza.** Lojas e contas de QA locais removidas (0 restantes).
- **Publicação do Contas a pagar (19/12/2026).** Aprovada pelo proprietário. Seguiu o mesmo ritual das outras publicações.
  - **Antes:** retrato de produção igual ao da publicação anterior; backup em `ordena-backups/pre-contas-baseline.json` e `pre-contas-8169464.bundle`; na Vercel só `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
  - **Banco:** 0040 aplicada (produção registra a versão `20261219002047`; 40 migrações). RLS em 60/60 tabelas, 123 políticas.
    - Políticas, índices, gatilhos, funções e colunas que já existiam: mesmos hashes de antes (só os objetos novos foram somados).
    - Permissões `payables.*`: 3 no gerente da morgr (66 → 69); 0 na morge e na `teste-basic-d2b941`, com as permissões, dados, arquivos e cadastro das duas idênticos.
    - Planos, versões, preços e direitos idênticos. Tarefa `ordena_payables_generate` (`17 3 * * *`) ativa no pg_cron. Tabelas novas com 0 linhas: nenhum dado de teste gravado em produção.
  - **Site:** `main` e `fase-h-wip` avançados para `cf9ea8d`; deploy de produção READY servindo ordenaapp.com.br (www redireciona).
  - **Varredura do bundle:** 108 arquivos (um pedaço novo, `Payables`); nenhum SHA, repositório, `N8N_*`, `phc_` ou `service_role`; `posthog` só no código desligado; a ponte n8n continua vazia (32 bytes).
  - **Navegador** (computador e celular): só ordenaapp.com.br e o Supabase do projeto, 0 erros de JS; `/app/morge/contas-a-pagar` sem login vai para `/entrar`.
  - **Sem login:** as funções `payables_*` respondem 401 e as 3 tabelas novas recusam a leitura (42501).
  - **Depois:** retrato salvo em `ordena-backups/post-contas-final.json`.
  - **Não validado em produção:** o uso logado da tela (cadastro de regra, baixa e reabertura), para não gravar dados de teste lá. Foi validado no ambiente local (E2E 43/43).

## Contas a pagar: aviso antecipado e atualização automática (branch `feat/payables-advance-reminders`), 19/12/2026 — publicado
- **O que mudou.**
  - **Aviso antecipado:** cada loja escolhe, na tela Contas a pagar, com quantos dias de antecedência quer ser avisada: só no dia, 1, 2, 3 (padrão), 5, 7, 10 ou 15 dias antes. Só quem tem `payables.manage` muda.
    - As contas dentro do prazo entram no número do menu, no aviso do Início e no aviso do dia, e ganham a etiqueta "vence em breve" na lista.
    - Cores: vermelho com atrasada, amarelo com conta de hoje, azul quando só há contas chegando.
  - **Atualização automática:** os lembretes são consultados de novo a cada 2 minutos com a aba visível e ao voltar para a aba, além de ao trocar de tela. A consulta só lê (GET).
    - O aviso do dia aparece sozinho na virada do dia, mesmo com o painel parado numa tela.
    - Com a tela Contas a pagar aberta, a lista se recarrega quando os lembretes mudam por algo feito fora dela (por exemplo, outra pessoa pagou). Não recarrega com uma janela aberta.
  - Continua só dentro do app: sem e-mail, WhatsApp ou push; n8n e PostHog continuam desligados.
- **Banco.** Migração `0041` aditiva: tabela `payables_settings` (uma linha por loja, RLS só de leitura, auditoria), `payables_save_settings` e a privada `payables_remind_days`.
  - `payables_reminders` (continua `stable`) e `payables_overview` ganham os campos do aviso antecipado; as chaves que já existiam continuam iguais.
  - Sem mudança em planos, preços, permissões, papéis, morge ou `teste-basic-d2b941`.
- **Testes locais.**
  - `test:db` ALL OK (1135 asserções, 20 novas); vitest 510/510 (3 novos); `tsc` limpo; ESLint com os mesmos 39 avisos.
  - E2E `e2e-payables` 55/55 (12 novas verificações, rodado 4 vezes), incluindo a atualização automática com o relógio do navegador adiantado e a checagem de que ela não grava nada. Capturas em `ordena-backups/capturas-aviso-antecipado/`.
- **Bateria completa (local, sem regressão).** Playwright 602/602; orders 48/48, dispatch 132/132, staff 49/49, routes 53/53; owner 38/39 (a falha conhecida "barra de hoje no gráfico"); nav 180/180, ui 70/70, menu 45/45; CRM 82/82.
- **Limpeza.** Lojas e contas de QA locais removidas (0 restantes).
- **Publicação (19/12/2026).** Aprovada pelo proprietário. Seguiu o mesmo ritual das outras publicações.
  - **Antes:** retrato de produção igual ao `post-contas-final.json`; backup em `ordena-backups/pre-aviso-baseline.json` e `pre-aviso-1273ae5.bundle`; na Vercel só `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
  - **Banco:** 0041 aplicada (produção registra `20261219034903`; 41 migrações). RLS em 61/61 tabelas, 124 políticas.
    - Políticas, índices, gatilhos e colunas que já existiam: mesmos hashes. Só `payables_reminders` e `payables_overview` foram substituídas (com as chaves antigas mantidas); `payables_reminders` continua `stable`.
    - `payables_settings` com 0 linhas: todas as lojas no padrão de 3 dias. Nenhum dado de teste gravado em produção.
    - Morge, `teste-basic-d2b941`, morgr (69 permissões), planos, versões, preços e direitos idênticos. Tarefa diária do pg_cron ativa.
  - **Site:** `main` e `fase-h-wip` avançados para `b51a72e`; deploy de produção READY.
  - **Varredura do bundle:** 108 arquivos; nenhum SHA, repositório, `N8N_*`, `phc_` ou `service_role`; a ponte n8n continua vazia (32 bytes).
  - **Navegador** (computador e celular): só ordenaapp.com.br e o Supabase do projeto, 0 erros de JS; `/app/morge/contas-a-pagar` sem login vai para `/entrar`.
  - **Sem login:** `payables_save_settings`, `payables_reminders` e `payables_overview` respondem 401; `payables_settings` recusa a leitura (42501).
  - **Depois:** retrato salvo em `ordena-backups/post-aviso-final.json`.
  - **Não validado em produção:** o uso logado (troca da antecedência e a atualização automática), para não gravar dados de teste lá. Foi validado no ambiente local (E2E 55/55).

## ORDENA Comandas — fase 1: comandas e mesas (branch `feat/ordena-comandas`), 19/12/2026 — publicado
- **O que mudou.** A tela **Mesas** virou **Comandas e mesas** (mesma rota `/app/<loja>/mesas`), em todos os planos pelo recurso `order_management`. Detalhes em `docs/COMANDAS.md`.
  - **Abas:** Visão geral (números do momento, comandas abertas e quadro das mesas), Comandas (com busca), Mesas (filtro por setor e situação) e Histórico (hoje, 7 ou 30 dias; tipo, situação, responsável e busca).
  - **Nova comanda:** comanda numerada (número automático, reaproveitado depois do fechamento) ou mesa livre, com cliente, telefone, pessoas, responsável e observações, todos opcionais. Número já aberto é recusado.
  - **Telefone:** só liga a comanda a um cliente já cadastrado no CRM; nunca cria cadastro. Quem não vê clientes (garçom) não recebe o telefone.
  - **Situações:** comanda Aberta, Em atendimento, Aguardando pagamento, Encerrada ou Cancelada; mesa Livre, Reservada, Aguardando limpeza, Ocupada ou Aguardando pagamento.
  - **Pedir a conta** (garçom/atendente), **servir rodada pronta** sem precisar da permissão de pedidos, **editar dados**, **trocar responsável** (gerente), **linha do tempo** da comanda.
  - **Gerenciar mesas:** lugares, setor, apagar mesa sem histórico e cadastro de setores.
  - **Papel de acesso Garçom:** só ver e lançar nas mesas (`tables.view`, `tables.create`); não fecha conta e não vê financeiro, clientes, relatórios ou configurações. Aparece na Equipe depois do Atendente. É diferente do cargo "Garçom" do Contas a pagar.
  - Fechar a conta, cozinha por rodada, impressão e financeiro continuam como no Garçom Mesa (uma receita por rodada paga, sem duplicar). Pagamento parcial, divisão, desconto e taxa de serviço ficam para a fase 2.
- **Banco.** Migração `0042` aditiva: 2 tabelas novas com RLS desde a criação (`dining_sectors`, `table_session_events`), colunas novas em `dining_tables` e `table_sessions`, 10 funções públicas novas, `table_board` e `table_session_detail` substituídas com as chaves antigas mantidas, papel `waiter` (checks ampliados, modelo e `provision_tenant`).
  - Lojas existentes recebem o papel Garçom sem membros, **menos a morge e as lojas `is_test`** (conferido num ensaio desfeito no banco local: loja real recebe, morge e loja de teste não).
  - Sem mudança em planos, preços, permissões existentes, morge ou `teste-basic-d2b941`.
- **Testes locais.**
  - `test:db` ALL OK (1242 asserções, 107 novas em `99_comandas.sql`); 3 testes antigos ajustados porque fixavam "5 papéis" e "nenhum papel Garçom".
  - vitest 524/524 (14 novos); `tsc` limpo; ESLint com os mesmos 39 avisos.
  - E2E novo `e2e-comandas` 54/54 (rodado 2 vezes); regressão do Garçom Mesa `e2e-tables` 52/52 contra a tela nova. Capturas em `ordena-backups/capturas-comandas/`.
- **Bateria completa (local, sem regressão).** Playwright 605/605 (3 a mais pelo cartão do Garçom na Equipe); orders 48/48, dispatch 132/132, staff 49/49, routes 53/53; owner 38/39 (a falha conhecida "barra de hoje no gráfico"); nav 180/180, ui 70/70, menu 45/45; CRM 82/82; Contas a pagar 55/55.
- **Limpeza.** Lojas e contas de QA locais removidas (0 restantes).
- **Publicação (19/12/2026), aprovada pelo proprietário.**
  - **Antes:** retrato igual ao da publicação anterior (`post-aviso-final.json`), salvo em `ordena-backups/pre-comandas-baseline.json`, mais o bundle git `pre-comandas-266ff77.bundle`. Nenhum papel Garçom em produção. Vercel só com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`: PostHog e n8n continuam desligados.
  - **Banco:** migração `0042` aplicada (42 migrações). As 19 funções novas ou substituídas têm o mesmo hash das testadas no `test:db`; as outras 244 não foram tocadas.
    - Políticas e gatilhos que já existiam: mesmos hashes. Acréscimos exatamente os da migração: 5 políticas, 7 índices, 5 gatilhos e 26 colunas. RLS 63/63.
    - Papel Garçom criado só na morgr, sem membros, com `tables.view` e `tables.create`. As 69 permissões antigas da morgr não mudaram (71 no total).
    - **Morge e `teste-basic-d2b941` não receberam o papel Garçom** e ficaram idênticas (loja, configurações, produtos, pedidos, membros, entregadores, arquivos e permissões). Planos, versões, preços e direitos idênticos; o ORDENA Insight continua liberado em todos os planos.
    - 0 setores e 0 eventos: nenhum dado de teste gravado em produção.
  - **Site:** `main` e `fase-h-wip` avançados por fast-forward para `c81fea7`; deploy de produção READY.
  - **Varredura do bundle:** 109 arquivos; nenhum SHA, repositório, `N8N_*`, `phc_` ou `service_role`; a ponte n8n continua vazia (32 bytes); o código das Comandas está no ar.
  - **Navegador:** só ordenaapp.com.br e o Supabase do projeto, 0 erros de JS; `/app/morge/mesas` e `/app/morge/equipe` sem login vão para `/entrar`.
  - **Sem login:** as 12 funções (10 novas, `table_board` e `table_session_detail`) respondem 401; `dining_sectors` e `table_session_events` recusam a leitura (42501).
  - **Depois:** retrato salvo em `ordena-backups/post-comandas-final.json`.
  - **Não validado em produção:** o uso logado (abrir comanda, pedir a conta, papel Garçom), para não gravar dados de teste lá. Foi validado no ambiente local (E2E 54/54 e regressão 52/52).

## Reservas de Mesa — fase 1.5 (branch `feat/ordena-reservas`), 19/12/2026 — publicada em 20/12/2026
- **O que é:** aba **Reservas** em Comandas e mesas e formulário "Nova reserva" pensado primeiro para o celular. Campos: nome, e-mail opcional (só registrado, sem envio), telefone (liga a um cliente que já existe no CRM), pessoas, dia, horário (só os livres para aquela quantidade de pessoas), mesa (Automática ou uma livre) e observação. Botões "Reservar mesa" e "Cancelar".
- **Agenda:** navegação por dia, resumo, Sentar (abre a comanda), Editar, Não veio, Cancelar, Desfazer, link wa.me opcional e Configurar reservas (duração, intervalo e antecedência).
- **Quadro de mesas:** mostra o aviso "Reserva HH:MM · Nome" quando a mesa tem reserva nas próximas 2 h.
- **Banco:** migração 0043, aditiva:
  - 2 tabelas com RLS e 6 funções;
  - trava de conflito por gatilho com *advisory lock*, sem extensão nova;
  - fuso da loja;
  - `delete_dining_table` passa a recusar mesa com reserva.
- **O que não muda:** nenhuma permissão nova e nenhum recurso de plano novo. O papel Garçom continua sem Financeiro e sem ver o contato do cliente. Morge, `teste-basic-d2b941`, planos e preços não mudam.
- **Testes:**
  - `test:db`: ALL OK, 1340 asserções (98 novas em `99_reservations.sql`);
  - vitest: 537/537;
  - `e2e-reservas`: 51/51, com celular, conflito simultâneo, Sentar e isolamento;
  - regressão `e2e-comandas` e `e2e-tables` mais a bateria completa local (resultados no relatório da entrega);
  - typecheck limpo; ESLint com 39 avisos, o mesmo número de antes.
- **Publicação (20/12/2026, aprovada), seguindo o mesmo ritual da fase 1:**
  1. **Antes:**
     - o retrato do banco ficou igual ao retrato final da fase 1 (`ordena-backups/pre-reservas-baseline.json`);
     - backup `pre-reservas-6f092cd.bundle` verificado;
     - na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Migração:** 0043 aplicada (versão `20261220164548`, 43 migrações).
     - As 12 funções novas ou substituídas têm o mesmo hash md5 do banco local do `test:db` (ALL OK, 1340).
     - As outras 262 funções ficaram idênticas.
     - Políticas, índices, gatilhos e colunas antigos estão idênticos. Acréscimos: políticas 129→131, índices 220→225, gatilhos 115→117, colunas 662→685, tabelas com RLS 63→65 (nenhuma sem RLS).
     - Nenhuma extensão nova. As tabelas novas estão vazias (0 reservas e 0 configurações). `anon` não tem acesso, e `authenticated` só tem SELECT, filtrado por RLS.
  3. **O que não mudou:**
     - morge (loja, configurações, produtos, pedidos, membros, entregadores, arquivos e permissões);
     - `teste-basic-d2b941`;
     - planos, versões, preços e direitos;
     - permissões da morgr (71) e papel Garçom só na morgr, com 0 membros.
     - O ORDENA Insight continua liberado em todos os planos (código e direitos inalterados).
  4. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `446f5ec`. Deploy de produção READY em www.ordenaapp.com.br.
  5. **Checagens em produção, só leitura:**
     - **Bundle:** 110 arquivos, sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves. Os números de `posthog`, `i.posthog.com` e `sb_secret` são os mesmos da versão anterior (código desligado, sem chave). O n8nBridge continua com 32 bytes.
     - **Navegação:** páginas públicas e `/app/mesas` em computador e celular, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições; a "ponte" só carrega o arquivo vazio.
     - **Acesso anônimo:** as 7 funções (6 novas mais `delete_dining_table`) respondem 401/42501. As 2 tabelas novas também respondem 401/42501.
     - Nenhum dado de teste foi gravado em produção.
  6. **Retrato final:** `ordena-backups/post-reservas-final.json`.

## ORDENA Comandas — fase 2: conta e pagamento (branch `feat/comandas-pagamento`), 20/12/2026 — publicada em 20/12/2026
- **Escopo:** pagamentos parciais e com várias formas (Pix só como registro manual), saldo sempre visível, divisão igual / por itens / valor livre, desconto com motivo e autor, taxa de serviço opcional (desligada por padrão, configurável por loja), estorno de pagamento refletido no Financeiro e no saldo, fechamento só quitado (ou "Fechar com saldo…" com motivo e evento), pré-conta, fechamento e comprovante em 80 mm e 58 mm. Detalhes em `docs/COMANDAS.md`.
- **Financeiro:** uma receita por pagamento (`financial_transactions.table_payment_id`); as rodadas pagas no fechamento não geram segunda receita; estorno cancela a receita; delivery e balcão inalterados.
- **Banco:** migração 0044, aditiva (3 tabelas novas com RLS, colunas novas, check de eventos ampliado, 7 funções públicas novas; `close_table` e `private.order_payment_to_finance` substituídas). Nenhuma extensão, permissão, plano ou preço novo.
- **Permissões:** receber, descontar, estornar e fechar exigem `tables.manage` (Gerente/Proprietário). O Garçom vê a pré-conta e o saldo, sem a lista de pagamentos, sem Financeiro e sem contato de clientes; o Atendente também não recebe.
- **Testes (local):**
  - `test:db`: ALL OK, 1428 asserções (88 novas em `99_table_billing.sql`; `99_comandas.sql` ajustado para a regra nova);
  - vitest: 556/556 (19 novos em `tableBill.test.ts`);
  - `e2e-conta`: 49/49 (garçom e dono no celular, desconto, divisão igual, estorno, por itens, troco, comprovante 58 mm, taxa retirada, fechar com saldo, Financeiro e isolamento);
  - regressão: `e2e-comandas` 54/54 e `e2e-tables` 52/52 (ajustados para uma receita por pagamento), `e2e-reservas` 51/51;
  - bateria completa local: Playwright 42 ok (6 pulados) e 605/605, orders 48/48, dispatch 132/132, staff 49/49, routes 53/53, owner 38/39 (a falha conhecida "barra de hoje"), nav 180/180, ui 70/70, menu 45/45, CRM 82/82, Contas a pagar 55/55;
  - typecheck limpo; ESLint com 39 avisos, o mesmo número de antes.
- **Decisões confirmadas pelo proprietário (20/12/2026):** o Atendente não registra pagamento; a taxa incide sobre o valor com desconto; estorno só com a comanda aberta; `close_table` preservada.
- **Publicação (20/12/2026, aprovada), seguindo o mesmo ritual das fases anteriores:**
  1. **Antes:**
     - o retrato do banco ficou igual ao retrato final da fase 1.5 (`ordena-backups/pre-conta-baseline.json`);
     - backup `pre-conta-46351ad.bundle` verificado;
     - na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Migração:** 0044 aplicada (versão `20261220200430`, 44 migrações).
     - As 13 funções novas ou substituídas (11 novas; `close_table` e `private.order_payment_to_finance` substituídas) têm o mesmo hash md5 do banco local do `test:db` (ALL OK, 1428).
     - As outras 272 funções ficaram idênticas (`5112467…`).
     - Políticas, índices, gatilhos e colunas antigos idênticos. Acréscimos: políticas 131→134, índices 225→232, gatilhos 117→118, funções 274→285, colunas 685→717, tabelas com RLS 65→68 (nenhuma sem RLS).
     - Check de eventos ampliado com os 5 tipos novos. Nenhuma extensão nova (6). Tabelas novas vazias; nenhuma comanda existente alterada; a receita existente ficou idêntica. `anon` sem acesso; `authenticated` só SELECT, filtrado por RLS.
  3. **O que não mudou:**
     - morge (loja, configurações, produtos, pedidos, membros, entregadores, arquivos e permissões);
     - `teste-basic-d2b941`;
     - planos, versões, preços e direitos;
     - permissões da morgr (71) e papel Garçom só na morgr, com 0 membros;
     - o ORDENA Insight continua liberado em todos os planos (nenhum arquivo dele mudou; direitos inalterados).
  4. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `cfdc692`. Deploy de produção `dpl_8GpwJpczEx8eY9HrjhovAZT7RRLk` READY em www.ordenaapp.com.br.
  5. **Checagens em produção, só leitura:**
     - **Bundle:** 110 arquivos, sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves. `posthog` 2, `i.posthog.com` 2 e `sb_secret` 1, iguais à versão anterior (código desligado, sem chave). O n8nBridge continua com 32 bytes. A tela nova está no pedaço `Tables-*.js`.
     - **Navegação:** páginas públicas e `/app/mesas` em computador e celular, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições; a "ponte" só carrega o arquivo vazio.
     - **Acesso anônimo:** as 8 funções (7 novas mais `close_table`) e as 3 tabelas novas respondem 401/42501.
     - Nenhum dado de teste foi gravado em produção.
  6. **Retratos:** `ordena-backups/post-conta-migracao.json` e `post-conta-final.json`.

## ORDENA Comandas — fase 3: transferências e correções (branch `feat/comandas-transferencias`), 20/12/2026 — publicada em 20/12/2026
- **Escopo:** trocar a comanda inteira de lugar (mesa livre ou número de comanda livre, com motivo opcional), mover itens (rodada inteira ou parte) para outra comanda aberta, mesa livre ou número de comanda, corrigir/remover itens com motivo obrigatório (remover o único item cancela a rodada), trocar o responsável (já existia). Detalhes em `docs/COMANDAS.md`.
- **Regras:** só com a comanda aberta e em rodadas não pagas; nunca abaixo do já pago por itens; a conta nunca fica menor que o já pago. Rodada dividida vira rodada nova no destino com o mesmo status na cozinha (sem voltar para a fila).
- **Auditoria e concorrência:** cada mudança gera evento com quem, quando, origem, destino, itens, valores e motivo; `FOR UPDATE` em comandas (ordem fixa), pedidos e itens; advisory lock dos cartões de comanda igual ao `open_tab`.
- **Financeiro e estoque:** nenhuma receita criada ou duplicada (só rodadas não pagas mudam). Estoque ajustado só onde houve baixa; o total baixado bate com o que ficou nas comandas.
- **Banco:** migração 0045, aditiva: sem tabela, coluna, permissão, plano ou extensão nova; check de eventos ampliado com 5 tipos; 3 funções públicas e 7 privadas novas; `private.table_session_log` e `private.table_round_log` substituídas (mesmo comportamento, mais o motivo e sem "rodada lançada" na rodada transferida).
- **Permissões:** tudo com `tables.manage` (Gerente/Proprietário). Garçom, Atendente e Cozinha recusados (42501); outra loja não acha a comanda (P0002). O Garçom continua só com `tables.view` e `tables.create`, sem Financeiro e sem contato de clientes.
- **Telas:** `pages/app/TableTransfer.tsx` ("Trocar de mesa" ampliado, "Mais ações → Mover itens" e "Corrigir itens"), `src/lib/tableTransfer.ts` e textos novos na linha do tempo.
- **Testes (local):**
  - `test:db`: ALL OK, 1516 asserções (88 novas em `99_table_transfers.sql`);
  - vitest: 567/567 (11 novos em `tableTransfer.test.ts`);
  - `e2e-transferencias`: 39/39 (garçom sem ações, troca de mesa com motivo no celular, mover rodada inteira e parte para comanda numerada no computador, correção e remoção, item pago que não sai, estoque, Financeiro, histórico na tela e isolamento);
  - regressão: `e2e-comandas` 54/54, `e2e-tables` 52/52 (a troca de mesa antiga continua igual), `e2e-reservas` 51/51, `e2e-conta` 49/49;
  - bateria completa local: Playwright 42 ok (6 pulados) e 605/605, orders 48/48, dispatch 132/132, staff 49/49, routes 53/53, owner 38/39 (a falha conhecida "barra de hoje"), nav 180/180, ui 70/70, menu 45/45, CRM 82/82, Contas a pagar 55/55;
  - typecheck limpo; ESLint com 39 avisos, o mesmo número de antes.
- **Publicação (20/12/2026, aprovada), seguindo o mesmo ritual das fases anteriores:**
  1. **Antes:**
     - o retrato do banco ficou igual ao retrato pós-migração da fase 2 (`ordena-backups/pre-transferencias-baseline.json`);
     - backup `pre-transferencias-cf2de60.bundle` verificado;
     - na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Migração:** 0045 aplicada com o arquivo exato do commit `20f2315` (versão `20261220214446`, 45 migrações).
     - As 12 funções novas ou substituídas (10 novas; `private.table_session_log` e `private.table_round_log` substituídas) têm o mesmo hash md5 do banco local do `test:db` (ALL OK, 1516).
     - As outras 283 funções ficaram idênticas (`f940ce7…`). Funções 285→295.
     - Políticas (134), índices (232), gatilhos (118), colunas (717) e tabelas com RLS (68, nenhuma sem RLS) idênticos. Só o check de eventos ganhou os 5 tipos novos. Nenhuma extensão nova (6).
     - Privilégios: as 3 funções públicas sem `anon` e com `authenticated`; as 7 privadas sem `anon` e sem `authenticated`.
     - Pedidos, comandas, Financeiro, eventos e estoque com o mesmo hash de antes (nenhum dado alterado).
  3. **O que não mudou:**
     - morge (loja, configurações, produtos, pedidos, membros, entregadores, arquivos e permissões);
     - `teste-basic-d2b941`;
     - planos, versões, preços e direitos;
     - permissões da morgr (71) e papel Garçom só na morgr, com 0 membros;
     - o ORDENA Insight continua liberado em todos os planos (nenhum arquivo dele mudou; direitos inalterados).
  4. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `20f2315`. Deploy de produção `dpl_A6U6bXCfnv7a6NVsT9M1dtaEvZKW` READY em www.ordenaapp.com.br.
  5. **Checagens em produção, só leitura:**
     - **Bundle:** 110 arquivos, sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves. `posthog` 2, `i.posthog.com` 2 e `sb_secret` 1, iguais à versão anterior (código desligado, sem chave). O n8nBridge continua com 32 bytes. A tela nova está no pedaço `Tables-*.js`.
     - **Navegação:** páginas públicas, `/morge` e `/app/mesas`, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições; a "ponte" só carrega o arquivo vazio.
     - **Acesso anônimo:** `transfer_session`, `move_table_items`, `correct_table_item` e `transfer_table` respondem 401/42501; as privadas nem são expostas (404).
     - Nenhum dado de teste foi gravado em produção.
  6. **Retratos:** `ordena-backups/post-transferencias-migracao.json` e um retrato final depois do deploy, idêntico ao pós-migração.

## ORDENA Comandas — fase 4: cozinha e impressão (branch `feat/comandas-cozinha`), 21/12/2026 — publicada em 21/12/2026
- **Escopo:** "Entregue ao cliente" por rodada, impressão da cozinha só com os itens novos (80 mm e 58 mm), ticket com mesa/comanda, rodada e responsável, e reimpressão registrada. Detalhes em `docs/COMANDAS.md`.
- **Banco:** migração 0046 (`20261226010000_ordena_0046_kitchen_print.sql`), exclusivamente aditiva, com RLS estrito por loja e sem extensões novas. Sem mudança em planos, preços, permissões, ORDENA Insight, PostHog ou n8n. O Garçom acompanha e marca entrega conforme a permissão, sem Financeiro e sem contato de clientes.
- **Telas:** `pages/app/KitchenPrint.tsx`, `Tables.tsx`, `src/lib/kitchenTicket.ts`, `tables.ts` e `printing.ts`. Nenhum arquivo de despacho foi alterado.
- **Testes (local):**
  - `test:db`: ALL OK, 1576 asserções (60 novas em `99_kitchen_print.sql`);
  - vitest: 581/581 (14 novos em `kitchenTicket.test.ts`);
  - `e2e-cozinha`: 47/47;
  - typecheck limpo; ESLint com 39 avisos, o mesmo número de antes.
- **Bateria completa local:** Playwright 42 ok (6 pulados) e 605/605, orders 48/48, staff 49/49, routes 53/53, owner 38/39 (a falha conhecida "barra de hoje"), nav 180/180, ui 70/70, menu 45/45, CRM 82/82, reservas 51/51, tables 52/52, conta 49/49, transferências 39/39, cozinha 47/47.
  - **Despacho:** na bateria falhou um passo de arrasto ("arrastar no quadro com o mouse"); rodado sozinho deu 131/132 (outro passo de arrasto, "subir no quadro: nova ordem no servidor") e, de novo, **132/132**. No `main`, a mesma suíte deu 132/132. A falha é intermitente, de arrasto, e a fase 4 não toca no despacho.
  - **Contas a pagar:** 54/55 ("conta cancelada sai das atrasadas").
  - **Comandas:** 38 passos ok e parada em "Histórico com filtros".
- **Comparação com o `main`** (worktree separado, mesmo banco local): as falhas restantes também ocorrem lá e não vêm da fase 4:
  - Contas a pagar: 54/55, mesma falha intermitente;
  - Comandas: para no mesmo "Histórico com filtros". O filtro "hoje" usa a data UTC do navegador, e depois das 21h de Brasília o dia já virou;
  - assistente: 27/29 no `main` (a prévia do link depende da Vercel; "sem forma de pagamento").
- **Publicação (21/12/2026, aprovada), seguindo o mesmo ritual das fases anteriores:**
  1. **Antes:**
     - o retrato do banco ficou igual ao retrato final da fase 3 (`ordena-backups/pre-cozinha-baseline.json`, idêntico a `post-transferencias-final.json`);
     - backup `pre-cozinha-a8d5799.bundle` verificado;
     - na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Migração:** 0046 aplicada com o arquivo exato do commit `9f2180f` (md5 `8b75783c…`; versão `20261221004108`, 46 migrações).
     - As 7 funções novas: 6 têm o mesmo hash md5 do banco local do `test:db` (ALL OK, 1576). A sétima, `private.kitchen_print_since`, guarda o momento da aplicação (21/12/2026 00:41 UTC), então o hash difere de propósito: rodadas lançadas antes disso não contam como "novas".
     - As outras 295 funções ficaram idênticas (`9085a43…`, o mesmo hash de antes). Funções 295→302.
     - Fora da tabela nova, políticas (134), índices (232), colunas (717) e gatilhos (118) ficaram idênticos. Entraram 1 política, 4 índices, 6 colunas e os 2 gatilhos novos em `orders`. RLS em 69 tabelas, nenhuma sem RLS. O check de eventos só ganhou `round_served` e `kitchen_printed`. Nenhuma extensão nova (6).
     - Privilégios: `kitchen_print_rounds` e `round_service_state` sem `anon` e com `authenticated`; as 5 privadas sem `anon` e sem `authenticated`. `table_round_prints`: só SELECT para `authenticated` (por `tables.view`), nada para `anon`, e começa vazia.
     - Pedidos, comandas, Financeiro e eventos com o mesmo hash de antes (nenhum dado alterado).
  3. **O que não mudou:**
     - morge (loja, configurações, produtos, pedidos, membros, entregadores, arquivos e permissões);
     - `teste-basic-d2b941`;
     - planos, versões, preços e direitos;
     - permissões da morgr (71) e papel Garçom só na morgr, com 0 membros;
     - o ORDENA Insight continua liberado em todos os planos (nenhum arquivo dele mudou; direitos inalterados).
  4. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `9f2180f`. Deploy de produção `dpl_9gwdGzUJnMoTz9aDFssTz5n5qQqT` READY em www.ordenaapp.com.br.
  5. **Checagens em produção, só leitura:**
     - **Bundle:** 110 arquivos, sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves. `posthog` 2, `i.posthog.com` 2 e `sb_secret` 1, iguais à versão anterior (código desligado, sem chave). O n8nBridge continua com 32 bytes. A tela nova está no pedaço `Tables-*.js`.
     - **Navegação** (computador e celular): páginas públicas, `/morge`, `/app/mesas` e `/app/cozinha`, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições; a "ponte" só carrega o arquivo vazio.
     - **Acesso anônimo:** `kitchen_print_rounds`, `round_service_state` e `serve_table_round` respondem 401/42501; as 5 privadas nem são expostas (404). Ler `table_round_prints` ou `table_session_events` dá 401/42501.
     - Nenhum dado de teste foi gravado em produção.
  6. **Retratos:** `ordena-backups/post-cozinha-migracao.json` e um retrato final depois do deploy (`post-cozinha-final.json`), idêntico ao pós-migração.

## Redesign do Início e barra lateral em 3 grupos (branch `feat/redesign-inicio`), 21/12/2026 — publicado em 21/12/2026
- **Escopo:** Início novo, com a mesma linguagem nos dois tamanhos.
  - Celular: operação. Ações rápidas, "Aguardando confirmação" em destaque, Pedidos, Vendas, Recebido e Em preparo,
    empty state com "Compartilhar loja pública", gráfico de 7 dias e barra de baixo Início, Pedidos, Cozinha, Menu.
  - Computador: gestão. Período Hoje/7/30 dias, 5 métricas, "O que precisa de atenção agora" com o ORDENA Radar,
    últimos pedidos, "Ver loja pública" e "Painel MASTER".
  - Barra lateral em 3 grupos: Operação do Dia, Gestão, Configurações e Conta.
  - Detalhes, estrutura de componentes e próximas etapas em `docs/REDESIGN.md`.
- **Regras:** sem dado inventado ("—" quando falta); a lista de pedidos mostra só o primeiro nome, nunca o telefone;
  7 e 30 dias só com `reports.view`; "Novo pedido" abre `Pedidos?novo=1` só com `orders.create`. O Garçom continua sem
  Financeiro e sem contato de clientes (o Início não muda nada para quem não tem `dashboard.view`). Fonte Manrope mantida.
- **Banco e regras:** nenhuma migração; permissões, planos, preços, morge, `teste-basic-d2b941`, ORDENA Insight, PostHog
  e n8n intocados.
- **Testes (local):** typecheck limpo; ESLint 39 avisos (igual); vitest 576/576 (9 novos); mock do Início 42/42;
  Playwright 42 ok (6 pulados); nav 174/174; ui 70/70; shift 32/32; insight 43/43; payables 55/55; staff 49/49;
  orders 48/48; tables 52/52; dispatch 132/132; owner 38/39 (falha conhecida "barra de hoje", igual ao `main`);
  wizard 28/29 (prévia do link depende da Vercel; o `main` dá 27/29); comandas para no "Histórico com filtros" também
  no `main` (filtro "hoje" pela data UTC do navegador depois das 21h de Brasília). Detalhes em `docs/REDESIGN.md`.
- **Revalidação sobre o `main` com a Fase 4 publicada (21/12/2026):** rebase sobre `5916390`, sem conflito de código
  (só `PROGRESS.md`). A Fase 4 não criou rota nem item de menu: a cozinha e a impressão ficam em "Comandas e mesas" e
  em "Cozinha", os dois em Operação do Dia. Erro de lint herdado do `main` corrigido em `e2e-cozinha.mjs` (variável sem
  uso). Resultados: typecheck limpo; ESLint 0 erros e 39 avisos; vitest 590/590; mock 42/42; Playwright 42 ok (6
  pulados); nav 174/174; ui 70/70; insight 43/43; payables 55/55; staff 49/49; orders 48/48; tables 52/52; cozinha
  47/47; owner 38/39 (conhecida); comandas para no "Histórico com filtros", igual ao `main`. Detalhes em
  `docs/REDESIGN.md`.
- **Publicação (21/12/2026, aprovada), seguindo o mesmo ritual das fases anteriores:**
  1. **Antes:**
     - o retrato do banco ficou igual ao retrato final da fase 4 das Comandas (`ordena-backups/pre-redesign-baseline.json`);
     - backup `pre-redesign-5916390.bundle` verificado;
     - na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Banco:** nenhuma migração (continuam 46, a última é a 0046).
  3. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `439529b`. Deploy de produção `dpl_9QND9S7F4oWTq5WWwsmeQhUFaasN` READY em www.ordenaapp.com.br.
  4. **Checagens em produção, só leitura:**
     - **Bundle:** 114 arquivos (eram 110; os novos são pedaços do Início), sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves. `posthog` 2, `i.posthog.com` 2 e `sb_secret` 1, iguais à versão anterior (código desligado, sem chave). O n8nBridge continua com 32 bytes. O Início novo está no pedaço `Dashboard-*.js`, e os 3 grupos da barra lateral no `index-*.js`.
     - **Navegação** (computador e celular): páginas públicas, `/morge`, `/app`, `/app/pedidos`, `/app/mesas` e `/app/cozinha`, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições; a "ponte" só carrega o arquivo vazio.
     - **Início logado com o bundle publicado:** o mock do Início rodou contra `ordenaapp.com.br`, com o Supabase todo simulado no navegador (nenhuma chamada ao projeto real e nenhum login real): 42/42, sem erros de JavaScript e sem domínio externo.
     - Nenhum dado de teste foi gravado em produção.
  5. **O que não mudou:** morge (loja, configurações, produtos, pedidos, membros, arquivos e permissões), `teste-basic-d2b941`, planos, versões, preços e direitos, o ORDENA Insight, as permissões da morgr (71) e o papel Garçom (só na morgr, 0 membros). Estrutura, funções, pedidos, Financeiro e comandas com os mesmos hashes.
  6. **Retratos:** `ordena-backups/pre-redesign-baseline.json` e `post-redesign-final.json`, idênticos.

## Comandas: filtro "hoje" do Histórico no fuso da loja (branch `fix/comandas-fuso-historico`), 20/12/2026 — publicado em 20/12/2026
- **Problema:** em "Comandas e mesas › Histórico", o período (Hoje, 7 ou 30 dias) era calculado com o relógio do aparelho (`historyRange` usava `getFullYear/getMonth/getDate`). O servidor (`service_history`) compara as datas no fuso da loja (`opened_at at time zone tenants.timezone`). Com o aparelho em UTC, depois das 21h de Brasília "hoje" virava o dia seguinte e o histórico do dia aparecia vazio. Era a falha do `e2e-comandas` em "Histórico com filtros", que também acontecia no `main`.
- **Correção (só no app):** `historyRange(period, timeZone, now)` passa a usar `todayIn`/`addDays`, os helpers de fuso que o Resumo do dia já usa (`src/lib/shiftReport.ts`). A tela lê `tenants.timezone`, que qualquer membro da loja já pode ler pela política atual, e usa `America/Sao_Paulo` quando o fuso não vem, o mesmo padrão do servidor. Nada muda no banco, nas migrações, nas permissões, nos planos ou nos preços, nem em morge, `teste-basic-d2b941`, ORDENA Insight, PostHog e n8n.
- **Testes (local):**
  - typecheck (app, E2E e Storybook) limpo; ESLint com 0 erros e 39 avisos;
  - vitest 591/591, com o processo em UTC e em `America/Sao_Paulo`. Teste novo para a virada do dia: 22h em Brasília (01h UTC) continua "hoje" da loja, 23h59 também, 00h já é o dia seguinte, e a virada de mês e de ano funciona;
  - `e2e-comandas` com o banco local, às 22h44 de Brasília: no `main` para em "Histórico com filtros" (38 passos ok); no branch, **54/54**, até o fim;
  - `e2e-tables` 52/52 no branch.
- **Observação, fora do escopo:** `src/lib/courierRoute.ts:189` (rotas "de hoje" do entregador) e `src/pages/app/Financial.tsx:25` (início do mês no Financeiro) também usam a data do aparelho. Vale revisar numa próxima correção.
- **Publicação (20/12/2026, horário de Brasília, aprovada):**
  1. **Antes:** retrato do banco com a assinatura `62d30a5…`, a mesma de depois do redesign (`ordena-backups/pre-fuso-baseline.json`); backup `pre-fuso-28f0662.bundle` verificado; na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Banco:** nenhuma migração (continuam 46).
  3. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `f8bb11a`. Deploy de produção `dpl_FC8H8nPuFDhUm8R2JqNaYVDTMQKo` READY em www.ordenaapp.com.br.
  4. **Checagens em produção, só leitura:**
     - **Bundle:** 114 arquivos, sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves; `posthog` 2, `i.posthog.com` 2 e `sb_secret` 1, iguais à versão anterior; n8nBridge com 32 bytes. A correção está no pedaço `Tables-*.js`, que lê `tenants.timezone`.
     - **Navegação** (computador e celular): páginas públicas, `/morge`, `/app`, `/app/mesas` e `/app/cozinha`, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições. Sem login, `/app/mesas` leva à tela de entrada: a checagem cobre o carregamento do código publicado, não o Histórico logado, que foi validado no E2E local (54/54).
     - Nenhum dado de teste foi gravado em produção.
  5. **O que não mudou:** morge, `teste-basic-d2b941`, planos, versões, preços e direitos, ORDENA Insight, permissões da morgr (71) e o papel Garçom (só na morgr, 0 membros). O retrato depois do deploy tem a mesma assinatura (`post-fuso-final.json`).

## Entregador e Financeiro no fuso da loja (branch `fix/fuso-entregador-financeiro`), 20/12/2026 — publicado em 20/12/2026 (horário de Brasília)
- **Problema (os dois pontos que ficaram de fora da correção do Histórico):**
  - **Entregador:** em "Minhas rotas", o grupo "Rotas de hoje encerradas" comparava as datas com `sameLocalDay`, ou seja, pelo dia do aparelho. O servidor (`courier_my_deliveries`) não filtra por dia: devolve as entregas ativas e as dos últimos 2 dias, e quem decide "hoje" é a tela. Com o aparelho fora do fuso da loja, uma rota fechada às 20h de Brasília (23h UTC) sumia de "hoje" às 22h de Brasília num aparelho em UTC, porque lá já era o dia seguinte.
  - **Financeiro:** o período padrão (início do mês até hoje) misturava `new Date(ano, mês, 1)` (relógio do aparelho) com `isoDate` (`toISOString`, em UTC). Já o servidor (`financial_summary`) compara `created_at at time zone tenants.timezone`. Num aparelho em UTC, depois das 21h de Brasília o "até" virava o dia seguinte; em 31/12 às 22h de Brasília, o "de" e o "até" iam para 1º de janeiro e o mês aparecia vazio. A data sugerida para um lançamento novo também podia sair com o dia seguinte.
- **Correção (só no app, sem banco, migrações ou permissões):**
  - `src/lib/courierRoute.ts`: `sameLocalDay` virou `sameStoreDay(iso, timeZone, now)`, que compara com `todayIn` do fuso da loja.
  - `src/lib/shiftReport.ts`: novo `monthToDate(timeZone, now)`, que devolve do dia 1º até hoje no fuso da loja.
  - `CourierPanel.tsx` e `Financial.tsx` leem `tenants.timezone` (entregador e dono são membros da loja e já leem `tenants` pela política `is_tenant_member`). Sem fuso, usam `America/Sao_Paulo`, como o servidor. No Financeiro, o período que a pessoa escolhe continua valendo; só o padrão e a data sugerida do lançamento usam o fuso da loja.
- **Testes (local):**
  - typecheck (app, E2E e Storybook) limpo; ESLint com 0 erros e 39 avisos (os mesmos de antes);
  - vitest **596/596**, com o processo em UTC e em `America/Sao_Paulo`. Testes novos: rota fechada às 20h de Brasília continua "de hoje" às 22h (01h UTC), ontem não conta, sem data não conta; `monthToDate` às 22h de Brasília, em 31/12 às 22h (ainda dezembro), à meia-noite de 1º/1 (já janeiro) e no dia 1º;
  - E2E com o banco local, às 23h34 de Brasília: `e2e-routes` 53/53 (inclui "rota encerrada vai para Rotas de hoje encerradas"), `e2e-dispatch` 132/132, `e2e-staff` 49/49, `e2e-payables` 55/55 (abre o Financeiro e confere a despesa do dia) e `e2e-owner` 38/39 (a falha conhecida da "barra de hoje"). Limpeza no fim: 0 lojas e 0 contas de QA.
  - **Limite do E2E:** o `e2e-routes` também passa no `main` (53/53), porque fecha a rota e confere na mesma hora: o defeito só aparece quando o fechamento e a consulta ficam em lados opostos da meia-noite do aparelho. Esse caso é coberto pelos testes unitários, não pelo E2E.
- **Achados fora do escopo (não corrigidos):** `src/pages/app/Dispatch.tsx:40` (`startOfToday` com `setHours(0)` do aparelho em "Concluídas hoje" e no resumo da Central de Despacho) e `src/pages/app/Reports.tsx:28-29` (período padrão com `isoDate`, em UTC) têm o mesmo tipo de problema.
- **Não mudou:** banco, migrações (continuam 46), permissões, planos, preços, morge, `teste-basic-d2b941`, ORDENA Insight, PostHog e n8n (desligados).
- **Publicação (20/12/2026 23h45, horário de Brasília, aprovada):**
  1. **Antes:** retrato do banco com a assinatura `62d30a5…`, a mesma da publicação anterior (`ordena-backups/pre-fuso2-baseline.json`); backup `pre-fuso2-00f94c8.bundle` verificado; na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Banco:** nenhuma migração (continuam 46, a última é a 0046).
  3. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `a516aa9`. Deploy de produção `dpl_EVvb3nJRMkdR7MNzwY4ewBrXYq8k` READY em www.ordenaapp.com.br.
  4. **Checagens em produção, só leitura:**
     - **Bundle:** 114 arquivos, sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves; `posthog` 2, `i.posthog.com` 2 e `sb_secret` 1, iguais à versão anterior; n8nBridge com 32 bytes. Os pedaços `CourierPanel-*.js` e `Financial-*.js` leem `tenants.timezone`, com `America/Sao_Paulo` quando o fuso não vem.
     - **Navegação** (computador e celular): páginas públicas, `/morge`, `/app`, `/app/financeiro`, `/app/minhas-entregas` e `/app/entregas`, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições. Sem login, as telas do app levam à entrada: a checagem cobre o carregamento do código publicado; o comportamento logado foi validado nos testes locais.
     - Nenhum dado de teste foi gravado em produção.
  5. **O que não mudou:** morge, `teste-basic-d2b941`, planos, versões, preços e direitos, ORDENA Insight, permissões da morgr (71) e o papel Garçom (só na morgr, 0 membros). O retrato depois do deploy tem a mesma assinatura (`post-fuso2-final.json`).

## Central de Despacho e Relatórios no fuso da loja (branch `fix/fuso-despacho-relatorios`), 21/12/2026 — publicado em 21/12/2026 (horário de Brasília)
- **Problema (os dois últimos pontos com a data do aparelho):**
  - **Central de Despacho:** "Concluídas hoje", o resumo do dia (`delivery_runs_summary`) e os avisos abertos hoje partiam de `startOfToday()`, a meia-noite do aparelho (`setHours(0)`). O servidor recebe esses limites como instantes (timestamptz) e não corrige o fuso, então o "hoje" era o dia do aparelho. Exemplo: num aparelho em UTC, às 22h de Brasília "hoje" começava às 21h de Brasília, e as saídas concluídas antes disso sumiam da lista e do resumo; num aparelho adiantado em relação à loja, entravam saídas da véspera.
  - **Relatórios:** o período padrão (últimos 30 dias) usava `isoDate`, em UTC. O servidor (`report_sales`) compara as datas no fuso da loja (`created_at at time zone tenants.timezone`). Depois das 21h de Brasília, o "até" virava o dia seguinte e o "de" andava um dia.
- **Correção (só no app, sem banco, migrações ou permissões):**
  - `src/lib/shiftReport.ts`: novos `lastDays(dias, fuso)` (datas dos últimos N dias no fuso da loja, com `todayIn`/`addDays`) e `storeTodayRange(fuso)` (meia-noite a meia-noite do dia da loja, em instantes UTC, com `zonedToUtc`).
  - `Dispatch.tsx` e `Reports.tsx` leem `tenants.timezone` (qualquer membro da loja lê `tenants` pela política `is_tenant_member`) e usam `America/Sao_Paulo` quando o fuso não vem, como o servidor. Nos Relatórios, o período que a pessoa escolhe continua valendo; só o padrão usa o fuso da loja.
- **Testes (local):**
  - typecheck (app, E2E e Storybook) limpo; ESLint com 0 erros e 39 avisos (os mesmos de antes);
  - vitest **603/603**, com o processo em UTC e em `America/Sao_Paulo`. Testes novos: `lastDays` às 22h de Brasília (01h UTC), em 31/12 às 22h (ainda 2026) e à meia-noite de 1º/1 (já 2027); `storeTodayRange` às 22h de Brasília (o dia começa às 03h UTC do dia da loja) e na virada de mês e de ano;
  - E2E com o banco local, à 00h01 de Brasília: `e2e-dispatch` 132/132 (inclui a saída em "Concluídas hoje"), `e2e-owner` 38/39 (Relatórios abrem e carregam sem erro; a falha é a conhecida da "barra de hoje") e `e2e-routes` 53/53. Limpeza no fim: 0 lojas e 0 contas de QA.
  - **Limite do E2E:** como nas correções anteriores, o E2E fecha a saída e confere na mesma hora, então não reproduz a virada do dia; esse caso é coberto pelos testes unitários.
- **Não mudou:** banco, migrações (continuam 46), permissões, planos, preços, morge, `teste-basic-d2b941`, ORDENA Insight, PostHog e n8n (desligados).
- **Publicação (21/12/2026 00h05, horário de Brasília, aprovada):**
  1. **Antes:** retrato do banco com a assinatura `62d30a5…`, a mesma da publicação anterior (`ordena-backups/pre-fuso3-baseline.json`); backup `pre-fuso3-3e73863.bundle` verificado; na Vercel só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
  2. **Banco:** nenhuma migração (continuam 46, a última é a 0046).
  3. **Git e deploy:** fast-forward do `main` e do `fase-h-wip` para `2c70767`. Deploy de produção `dpl_HV18EiDsEmarozBw1FvLY9KWe5ha` READY em www.ordenaapp.com.br.
  4. **Checagens em produção, só leitura:**
     - **Bundle:** 114 arquivos, sem SHAs, nomes de testes, `ordena.test`, `service_role` ou chaves; `posthog` 2, `i.posthog.com` 2 e `sb_secret` 1, iguais à versão anterior; n8nBridge com 32 bytes. Os pedaços `Dispatch-*.js` e `Reports-*.js` leem `tenants.timezone` (com `America/Sao_Paulo` quando o fuso não vem), importam os helpers do pedaço `shiftReport-*.js` e não têm mais `setHours`.
     - **Navegação** (computador e celular): páginas públicas, `/morge`, `/app`, `/app/despacho`, `/app/relatorios` e `/app/entregas`, com 0 erros de JavaScript. Só `ordenaapp.com.br` e o Supabase recebem requisições. Sem login, as telas do app levam à entrada: a checagem cobre o carregamento do código publicado; o comportamento logado foi validado nos testes locais.
     - Nenhum dado de teste foi gravado em produção.
  5. **O que não mudou:** morge, `teste-basic-d2b941`, planos, versões, preços e direitos, ORDENA Insight, permissões da morgr (71) e o papel Garçom (só na morgr, 0 membros). O retrato depois do deploy tem a mesma assinatura (`post-fuso3-final.json`).

## E2E: "barra de hoje" do `e2e-owner` e arrasto do `e2e-dispatch` (branch `fix/e2e-owner-despacho`), 21/12/2026 — no branch, não publicado
- **`e2e-owner` 38/39, "barra de hoje" — causa: pré-condição da loja de teste, não defeito do app.**
  - O passo mede o gráfico do Início e espera que a barra de hoje tenha mais da metade da altura. No banco local, a loja de QA nasce sem pedidos: o servidor (`dashboard_summary`) devolve vendas 0 para hoje e a barra fica com o mínimo de 3 px (`{"top":176,"last":3}`). Em produção, a loja de teste tem vendas e o passo sempre passou (39/39).
  - **Correção (só testes):** `qa-local.mjs seed-sales <slug>` abre a loja de QA local, cria um produto e faz 1 pedido pela vitrine pública (`place_order`), o mesmo caminho do `e2e-orders`; só aceita lojas `qa-*` marcadas como teste no banco local. O `e2e-owner` agora confere a pré-condição no servidor: sem vendas hoje, a falha diz "pré-condição: a loja não tem vendas hoje", em vez de parecer defeito do gráfico. O critério do passo não mudou.
- **`e2e-dispatch`, "arrastar no quadro com o mouse" intermitente — causa: o mouse cru do teste, não a Central.**
  - Reprodução: 6 rodadas sem latência e com 250 ms fixos passaram; com latência aleatória de 0 a 900 ms nas chamadas ao Supabase (como em produção), falhou 4 de 4.
  - Instrumentação (só numa cópia temporária do teste): anúncios do dnd kit, chamadas `delivery_run_reorder`, posição da alça e capturas. Na falha, o dnd kit não anunciava nada (o arraste nem começava). A alça do pedido arrastado (a 2ª parada) ficava abaixo da borda da janela de 860 px: `mouse.down` do Playwright não rola a página como o `click()`, e a posição de rolagem dependia de onde o clique anterior ("Descer") tinha deixado a tela, o que varia com o tempo das respostas.
  - A UI não tem corrida: o `useData` já descarta respostas fora de ordem, as ações só liberam a lista depois de recarregar, e nas rodadas instrumentadas em que o arraste começou ele sempre gravou a ordem nova.
  - **Correção (só testes):** o `dragByMouse` centraliza a alça na tela, espera a rede assentar e a posição ficar parada, mede alça e alvo logo antes de apertar e devolve se o dnd kit anunciou o início do arraste, mostrado na mensagem de falha. Uma tentativa intermediária, que seguia o alvo a cada passo, piorou (5 de 5 falhas): durante o arraste o dnd kit desloca o item de destino para abrir espaço, então o alvo é medido uma vez.
- **Testes (local):** typecheck (app, E2E e Storybook) limpo; ESLint com 0 erros e 39 avisos; vitest 603/603 em UTC e em `America/Sao_Paulo` (nenhum código do app mudou).
  - `e2e-owner` com dados: sem semear, 38/39 com a mensagem de pré-condição; com `seed-sales`, **39/39**.
  - `e2e-dispatch`: **132/132 em 3 rodadas seguidas** sem latência e **132/132 em 5 rodadas seguidas** com latência aleatória de 0 a 900 ms (antes da correção: 4 de 4 falhas nesse cenário).
  - Limpeza no fim de cada bateria: 0 lojas e 0 contas de QA no banco local.
- **Não mudou:** app, banco, migrações (continuam 46), permissões, planos, preços, morge, `teste-basic-d2b941`, ORDENA Insight, PostHog e n8n (desligados). Nada foi feito em produção.

## ORDENA NEXA — Onda 0: auditoria (branch `feat/nexa-auditoria`), 21/12/2026 — só documentação
- Documentos: `docs/nexa/ARCHITECTURE_AND_BILLING.md`, `docs/nexa/DATABASE_AND_SECURITY.md` e `docs/nexa/PROGRESS.md`.
- Feito só com leitura (banco local e consultas de leitura em produção). Nenhuma mudança no app, no banco, nas migrações ou na produção; assinatura do banco de produção `62d30a5…`, igual à anterior.

## ORDENA NEXA — Onda 1: base comercial, schema e telas (branch `feat/nexa-wave-1`), 21/12/2026 — PUBLICADA (vendas fechadas)
- Migração `0047_nexa_commercial_base` (aditiva): 10 tabelas `nexa_*` com RLS, assinatura paralela ao plano principal
  (sem chave estrangeira para `subscriptions`/`billing_checkouts`/`plans`), preço versionado (R$ 99,90/mês inicial),
  8 estados, carência/atraso/suspensão, franquias mensais congeladas, WhatsApp sem token (`direct_cloud_api`,
  `embedded_signup`, `master_admin`), auditoria e fila em tabela com idempotência; permissões `nexa.*` sem concessão
  automática (Garçom, Cozinha e Entregador sempre recusados); NEXA MASTER independente; rotina `ordena_nexa_process`.
- Acesso pago só com pagamento confirmado (`private.nexa_apply_payment`); contratar só cria cobrança pendente.
- Edge Functions novas (não implantadas): `nexa-billing-checkout` e `nexa-billing-webhook`. Billing atual intocado.
- Telas sob demanda: `/app/<loja>/nexa` (ORDENA NEXA) e `/master/nexa` (GESTÃO NEXA).
- Testes: `test:db` 1692/1692; vitest 620/620 (UTC e São Paulo); tipos OK; ESLint 0 erros/39 avisos (igual à base);
  E2E local `scripts/e2e-nexa.mjs` 26/26 em 2 rodadas, com limpeza.
- **Publicação (21/12/2026):** 0047 aplicada (47 migrações, `20261221154834`), idêntica ao banco local objeto a objeto;
  `main`/`fase-h-wip` em `a132747`; deploy `dpl_7mtVujckyhkacDVBpz1oeUQzqD8P` READY. Assinatura do banco
  `62d30a54…` → `bc91b97c…`; tudo fora do NEXA com hash idêntico ao anterior (planos, preços, `morge`,
  `teste-basic-d2b941`, Garçom 0 membros, Insight, billing). Vendas fechadas (`accepting_new = false`, franquias nulas);
  Edge Functions do NEXA não implantadas; PostHog e n8n desligados.
- Detalhes, limites e pendências externas: `docs/nexa/PROGRESS.md`.
