# Procedimento de publicação da migration 0051 (pente-fino, fase 1)

**Estado:** **executado em 22/12/2026 às 14:58:59 UTC** (versão registrada `20261222145859`), com autorização do proprietário. Todas as validações passaram e a reversão não foi necessária. Registro em `docs/PROGRESS.md`.

Arquivo: `supabase/migrations/20261231010000_ordena_0051_pente_fino_fase1.sql`.
Reversão testada: `supabase/rollbacks/ordena_0051_rollback.sql`.

Regras deste procedimento:
- não usar `supabase db push`;
- não renomear migrations antigas;
- não alinhar o histórico;
- não reimplantar Edge Functions;
- não alterar configurações.

## O que a 0051 faz no banco
- Recria com `CREATE OR REPLACE` cinco funções, que mantêm dono, ACL e gatilhos:
  - `private.order_payment_to_finance()`;
  - `private.add_table_payment(table_sessions, numeric, text, numeric, text, integer)`;
  - `private.price_order(uuid, jsonb, text, uuid, text, boolean, boolean)`;
  - `private.orders_stock()`;
  - `public.set_role_permissions(uuid, text[])`.
- Recria a policy `role_permissions_write`, de INSERT em `public.role_permissions`.
- **Não** cria nem altera tabela, coluna, índice, extensão ou dado. Também não depende das 0048–0050 do NEXA.
- Os locks são curtos. Cada função trava só a própria definição. O `drop/create policy` pede um lock exclusivo
  instantâneo em `role_permissions`, uma tabela pequena que só muda quando alguém edita um papel.

## Conferência prévia já feita (22/12/2026, só leitura)
- Impressões digitais (`md5(pg_get_functiondef)` e a expressão da policy) **idênticas em produção e no repositório
  sem a 0051**. A 0051 substitui exatamente o que espera encontrar.
- ACL, dono e gatilhos (`orders_stock`, `orders_payment_finance`, ambos ativos) iguais aos locais. Num banco local,
  continuam iguais depois da 0051.
- Nenhum produto com `track_stock` e `stock_qty < 0`. dblink, pg_net e pgmq **não** estão instalados (a 0051 não usa
  nenhum deles; o dblink é só dos testes locais).
- Teste local: aplicar a 0051 e depois a reversão devolve as 6 impressões exatamente aos valores anteriores.

| Objeto | Antes (produção hoje) | Depois da 0051 (esperado) |
|---|---|---|
| policy role_permissions_write | `3a6008df31f39ed0e3859284b781bd89` | `c86620d33193059a421ab7fdb7e27d2d` |
| private.add_table_payment(…) | `035e7ddcde036d3b45abd307587bb34c` | `9f1201861af1447d6ba500d395562f64` |
| private.order_payment_to_finance() | `5871e46485bfce72f74db09e4ae1748e` | `4eb6ee6cadc35b8c5d93aa0fc348287f` |
| private.orders_stock() | `50211ef558e56f76d7bdea85dad38230` | `742143a8b3ef2e1e9ba5bb3743ea8681` |
| private.price_order(…, boolean, boolean) | `aa96d1477ad07f3000bfa23c18021641` | `59e5c76304986bf9fe7adaa2ab476e3d` |
| public.set_role_permissions(uuid, text[]) | `e58fe895f3e0c21c808134b6a32479f1` | `f28b0b57caa93c58d152d2064edebcde` |
| private.price_order(…, boolean) (6 argumentos) | `da9e2083a6ffa2f5ff24372907b64106` | **inalterado** |

A consulta das impressões (só leitura) é a mesma nos passos 3 e 5:

```sql
select p.oid::regprocedure::text as fn, md5(pg_get_functiondef(p.oid)) as hash
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (('private','order_payment_to_finance'),('private','add_table_payment'),
  ('private','price_order'),('private','orders_stock'),('public','set_role_permissions'))
union all
select 'policy role_permissions_write', md5(coalesce(pg_get_expr(polqual, polrelid),'') || '|' ||
  coalesce(pg_get_expr(polwithcheck, polrelid),'') || '|' || polcmd::text || '|' ||
  (select string_agg(rolname, ',' order by rolname) from pg_roles where oid = any(polroles)))
from pg_policy where polname = 'role_permissions_write'
order by 1;
```

## Passo a passo

### 1. Janela e pré-condições
- Escolher um horário de pouco movimento nas lojas (fora do almoço e do jantar). A aplicação leva menos de um segundo.
- Ninguém publicando outra migration ao mesmo tempo. Em especial, **não** publicar 0048–0050 do NEXA no mesmo
  momento: são independentes, uma por vez.
- O `main` já contém a 0051 (`e30de75`) e o frontend já está no ar. O frontend **não depende** da 0051: a fila nova
  funciona com ou sem ela.

### 2. Backup
1. No painel do Supabase, abrir **Database → Backups** e conferir se existe backup diário recente. No plano free,
   normalmente não há backup restaurável pelo painel. Registrar o que aparece.
2. **Cópia das definições atuais, tiradas de produção na hora** (é o backup que importa: a 0051 só troca definições):
   ```sql
   select p.oid::regprocedure::text, pg_get_functiondef(p.oid)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname, p.proname) in (('private','order_payment_to_finance'),('private','add_table_payment'),
     ('private','price_order'),('private','orders_stock'),('public','set_role_permissions'));
   ```
   Também a policy:
   ```sql
   select polname, polcmd, pg_get_expr(polwithcheck, polrelid), polroles::regrole[] from pg_policy where polname = 'role_permissions_write';
   ```
   Salvar o resultado num arquivo datado, fora do repositório (contém só código, nenhum dado pessoal). Conferir que
   as impressões batem com a coluna "Antes" da tabela acima. Se baterem, `ordena_0051_rollback.sql` restaura
   exatamente esse estado.
3. Opcional, recomendado se houver acesso à senha do banco: `pg_dump --schema-only`, feito pelo proprietário na
   própria máquina. A 0051 não altera dados, então não é necessário backup de dados para ela.

### 3. Estado atual do banco (só leitura, imediatamente antes)
- `list_migrations`: a última deve ser `ordena_0047_nexa_commercial_base` (`20261221154834`), e **não** pode existir
  `ordena_0051_*`. Se existir, parar.
- Consulta das impressões: as 7 linhas iguais à coluna "Antes". **Qualquer diferença: parar**, porque alguém mudou
  essas funções depois da conferência.
- `select count(*) from public.products where track_stock and stock_qty < 0;` deve dar 0. Anotar o valor.
- `get_advisors` (security): anotar a lista para comparar depois.

### 4. Aplicação individual
- Usar **somente** `apply_migration` do MCP do Supabase:
  - `name = ordena_0051_pente_fino_fase1`;
  - `query` = conteúdo **exato** do arquivo do `main`, conferido por `md5sum` antes de enviar.
- Uma única chamada, sem outras migrations antes nem depois.
- O Supabase registra a versão com a hora da aplicação, como nas outras desde a 0017. **Não** renomear o arquivo.
- Se a chamada devolver erro, ir para "Falha durante a aplicação", abaixo.

### 5. Validação em produção
Imediata, só leitura:
1. `list_migrations` mostra `ordena_0051_pente_fino_fase1` como a última.
2. Consulta das impressões: as 6 linhas com os valores da coluna "Depois" e a versão de 6 argumentos de
   `price_order` inalterada.
3. ACL, dono e gatilhos iguais aos de antes (consulta de `proacl`, `proowner` e `pg_trigger`, registrada na
   conferência prévia).
4. `get_advisors` (security): sem aviso novo.
5. `query_logs` (postgres e api) nos primeiros 15 minutos: sem erros novos fora de "Estoque insuficiente…" (22023)
   e "Você só pode conceder…" (42501), que são as recusas esperadas.

Funcional, sem tocar em dados reais:
6. Opcional, com autorização: E2E com contas de QA temporárias (`npm run test:e2e` e `test:e2e:ops`), seguido de
   `remove_qa_data.sql`, como nas publicações anteriores. Cobre pedido, confirmação, pagamento e permissões.
7. No dia seguinte, só leitura: os lançamentos de venda criados depois da publicação têm `due_date` igual ao dia
   da loja. Usar `financial_transactions` com `created_at` após a publicação, comparando com
   `(created_at at time zone tenants.timezone)::date`.

Registrar no `docs/PROGRESS.md` a versão gravada, as impressões e o resultado.

## Plano de recuperação
- **Falha durante a aplicação** (erro no `apply_migration`):
  - Conferir as impressões. Se estiverem todas em "Antes", nada mudou: investigar e só reaplicar com nova
    autorização.
  - Se estiverem mistas (aplicação parcial), não é perigoso: cada comando é `CREATE OR REPLACE`, e a policy, se
    ficar ausente, apenas **bloqueia** INSERT direto em `role_permissions` (falha fechada; a tela usa
    `set_role_permissions`).
  - Resolver aplicando a reversão (abaixo) ou, com autorização, reaplicando o mesmo conteúdo.
- **Problema depois de publicar** (validação falhou ou comportamento inesperado nas lojas):
  1. Aplicar `supabase/rollbacks/ordena_0051_rollback.sql` inteiro com `execute_sql`. O script tem `begin`/`commit`,
     restaura as 5 funções e a policy, e não mexe em dados.
  2. Conferir que as impressões voltaram à coluna "Antes".
  3. **Não** apagar o registro da 0051 em `supabase_migrations.schema_migrations` sem autorização. Anotar no
     `PROGRESS.md` que ela foi revertida. Uma correção posterior entra como 0052.
  4. O frontend não precisa voltar atrás, porque funciona com e sem a 0051. Se mesmo assim for preciso, use o
     Vercel → Instant Rollback para o deploy anterior ao `e30de75`.
- **Efeitos da reversão:** voltam o lançamento em UTC, a conferência de estoque linha a linha, a baixa sem trava e a
  concessão livre de permissões. Lançamentos e baixas feitos com a 0051 no ar continuam corretos e não precisam de
  ajuste.
