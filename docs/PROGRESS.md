# Progresso

Última atualização: 2026-12-05.

## Verificado
| Item | Como |
|---|---|
| Esquema, RLS, motor de planos, pedidos, cobrança, simulador | 113 asserções SQL passando (`npm run test:db`, Postgres 16 local com shim do Supabase) |
| Isolamento entre estabelecimentos, manipulação de IDs, auto-escalada do proprietário | Incluído nas asserções acima |
| Frontend | `tsc -b` sem erros, `vite build` ok, 6 testes unitários |
| Contrato frontend ↔ banco | Script conferiu nomes e parâmetros de 64 chamadas RPC e colunas de ~85 consultas contra o esquema real |
| Telas públicas | Renderizadas no Chromium sem erros de execução (início, entrar, cadastro, loja inexistente) |
| Edge Functions | `deno check` sem erros; teste unitário da assinatura do webhook |

## Escrito, mas NÃO validado em ambiente real
- Todas as telas autenticadas (estabelecimento e MASTER) contra um Supabase de verdade.
- Auth (cadastro, confirmação de e-mail, redefinição de senha, convite de funcionário).
- Realtime (pedidos/cozinha/entregas) e upload de imagens no Storage.
- pg_cron em produção.
- Mercado Pago sandbox (checkout, webhook, aprovação/recusa).
- Implantação na Vercel.

## Próximos passos
1. Proprietário decide o projeto Supabase e conecta o GitHub (ver relatório).
2. Aplicar migrations num projeto de homologação, rodar advisors e repetir os testes SQL lá.
3. Teste ponta a ponta com Playwright contra a homologação (cadastro → cardápio → pedido na loja → cozinha → entrega → financeiro).
4. Validar Mercado Pago no sandbox com o roteiro de INTEGRATIONS.md.
5. Implantar na Vercel (preview), depois produção.
