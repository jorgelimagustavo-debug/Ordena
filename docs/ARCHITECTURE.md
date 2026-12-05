# Arquitetura

```
Navegador (React 19 + Vite + Tailwind 4)          Vercel (SPA estática + cabeçalhos de segurança)
   │  supabase-js com chave publicável (anon)
   ▼
Supabase
 ├─ Auth ............ contas (proprietário, funcionários, admins da plataforma)
 ├─ PostgREST ....... tabelas com RLS + RPCs (funções SQL) — toda regra de negócio
 ├─ Realtime ........ orders, order_status_history, deliveries
 ├─ Storage ......... bucket tenant-public (imagens; pasta = id do estabelecimento)
 ├─ Edge Functions .. billing-checkout, mercadopago-webhook, staff-invite, admin-test-users
 └─ pg_cron ......... process_subscriptions a cada 15 min (renovação, inadimplência, suspensão)
                                   │
                                   ▼
                             Mercado Pago (sandbox → produção)
```

## Camadas
- **`public`**: tabelas expostas pela API, todas com RLS. Escritas sensíveis (assinatura, cobrança, exceções,
  membros, pedidos) não têm política de escrita: passam apenas por RPCs `security definer` que validam tudo.
- **`private`**: funções auxiliares do motor (`effective_entitlements`, `has_feature`, `has_permission_for`, `can_perm`,
  `consume_limit`, ciclo de vida da assinatura). Não é exposto pela API. Todas com `search_path=''`.
- **Edge Functions**: única parte que usa a chave de serviço; sempre validam o chamador antes.

## Perfis
| Perfil | Onde está | O que acessa |
|---|---|---|
| Platform Owner / Admin | `platform_admins` | Painel `/master`. Não lê pedidos nem clientes de estabelecimentos reais (LGPD). Migrar assinaturas e aprovar pagamento manual: só Owner. |
| Proprietário | `tenant_users.is_owner` | Tudo o que o plano libera no seu estabelecimento |
| Gerente, Atendente, Cozinha, Entregador | `tenant_users` + `roles` | Permissões do papel ∩ recursos do plano |

## Rotas do frontend
- Públicas: `/`, `/entrar`, `/cadastro`, `/redefinir-senha`, `/:slug` (loja), `/pedido/:token` (acompanhamento).
- Estabelecimento: `/app/:slug/...` (pedidos, cozinha, entregas, minhas-entregas, cardápio, combos, promoções,
  cupons, estoque, clientes, crm, financeiro, relatórios, análises, equipe, configurações, assinatura).
- Plataforma: `/master` (estabelecimentos, planos, simulador, auditoria, configurações).

## Decisões
- **Sem backend próprio**: regras no Postgres reduzem a superfície e garantem a mesma checagem para qualquer cliente.
- **Erros padronizados**: limite → SQLSTATE `P0402`, recurso fora do plano → `P0403` (detalhe JSON com plano sugerido),
  permissão → `42501`. O frontend abre o aviso de upgrade a partir desses códigos.
- **Preço sempre recalculado no servidor** (`price_order`); o carrinho do navegador é só uma sugestão.
