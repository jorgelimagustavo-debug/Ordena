# Progresso

Última atualização: 2026-12-05.

Ambiente de homologação: Supabase **`rwxxbsijionspnocilat`** (ORDENA, sa-east-1, plano free) — projeto novo,
separado do protótipo "Projeto 02". Vercel: projeto **`ordena`** (`prj_Q8FQrNF3zo7Iyl5e2rKGnOfrxwK5`, time MJ SITES).

## Verificado (com evidência)
| Item | Como |
|---|---|
| Migrations 0001–0014 aplicadas no Supabase real | `apply_migration` via MCP; RLS ativo nas 43 tabelas públicas (0 sem RLS) |
| pg_cron, Storage, Realtime no projeto real | `cron.job` lista `ordena_process_subscriptions`; bucket `tenant-public` + 3 políticas; 3 tabelas na publicação realtime |
| Esquema, RLS, motor de planos, pedidos, cobrança, simulador (local) | 116 asserções SQL (`npm run test:db`) |
| **Fluxo real contra o Supabase** | `npm run test:e2e`: 52/52 — login, onboarding (trial BASIC), cardápio via RLS, vitrine anônima, cotação no servidor, pedido gravado antes do WhatsApp, acompanhamento público, painel, permissões da cozinha, isolamento entre estabelecimentos, bloqueio de recurso (P0403) e de limite (80 produtos), MASTER, simulador (trial → vencimento → checkout → pagamento simulado → PRO ativo), simulador recusa estabelecimento real |
| **Navegador (Chromium) contra o Supabase real** | Build de produção: vitrine → sacola → pedido → `wa.me/55…` aberto só depois do `place_order`; pedido aparece no painel do proprietário; 4 telas MASTER renderizam; 0 erros JS |
| Edge Functions publicadas | `billing-checkout`, `staff-invite`, `admin-test-users` (JWT obrigatório) e `mercadopago-webhook` (sem JWT, assinatura HMAC). Testes HTTP: 401 sem login, 403 para não-admin e para estabelecimento real, criação de contas de teste com login funcionando, webhook ignora eventos irrelevantes e responde 503 enquanto o Mercado Pago não estiver configurado |
| Advisors do Supabase | Segurança: só avisos esperados (RPCs SECURITY DEFINER com checagem interna de permissão; `tenant_order_counters` acessada só por função). Desempenho: 36 FKs sem índice → corrigidas na migration 0013 |
| Frontend | `tsc -b` sem erros, `vite build` ok, 7 testes unitários |

## Corrigido nesta etapa
- **WhatsApp da loja sem DDI** gerava link `wa.me` para outro país (achado no teste de navegador). Normalização no banco (`normalize_phone` + gatilhos, migration 0014) e no frontend (`whatsappDigits`).
- Webhook do Mercado Pago retornava 500 sem segredos configurados → agora 503 explícito (o Mercado Pago reenvia).
- Chave React duplicada na lista de eventos do Simulador.
- 36 índices de chaves estrangeiras (migration 0013).

## Pendente — depende do proprietário
- **GitHub**: conectar a conta e indicar owner/repo. Sem isso não há push nem deploy automático na Vercel.
- **Mercado Pago sandbox**: cadastrar `MP_ACCESS_TOKEN` (teste) e `MP_WEBHOOK_SECRET` nos Secrets das Edge Functions; então validar checkout e webhook reais (roteiro em INTEGRATIONS.md).
- **Proprietário da plataforma**: e-mail da conta que será `platform_owner`.
- **SMTP próprio** para e-mails de cadastro/convite (o SMTP padrão do Supabase só envia para membros da organização).

## Escrito, ainda NÃO validado em ambiente real
- Deploy na Vercel (aguarda GitHub) e teste do site publicado.
- Mercado Pago sandbox de ponta a ponta (aguarda credenciais).
- E-mails de Auth: confirmação de cadastro, redefinição de senha, convite (`staff-invite`) — aguardam SMTP.
- Upload de imagem no Storage pela interface e eventos Realtime no navegador.

## Dados de QA no projeto de homologação
Contas `qa.owner|qa.staff|qa.courier|qa.admin@ordena.test` (senhas aleatórias, fora do repositório; `qa.admin` é
`platform_admin` só para testes) e estabelecimentos de teste do simulador. Remover antes de virar produção:
```sql
delete from auth.users where email like '%@ordena.test' or email like 'teste-%@example.com';
```
