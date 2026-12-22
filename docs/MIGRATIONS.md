# Migrations: convenção de numeração

Vale a partir da 0051 (pente-fino, fase 1). Regra automatizada em `scripts/migrations.mjs`, conferida pelo vitest em
`src/lib/migrations.test.ts`.

## Nome

```
<versão>_ordena_<NNNN>_<descricao>.sql
20261231010000_ordena_0051_pente_fino_fase1.sql
```

- **versão** (14 dígitos): tem o *formato* de data (`AAAAMMDDhhmmss`), mas funciona como **contador**. A próxima versão
  é sempre o **dia seguinte à maior versão existente ou reservada, às 01:00:00**. Exemplo: depois de `20261231010000` vem
  `20270101010000`.
- **NNNN**: número sequencial, sem pular nem repetir. As reservas também contam.
- **descricao**: em `snake_case`, só com letras minúsculas, números e `_`.

## Como o projeto registra as migrations (conferido em produção em 22/12/2026, só leitura)

- Em produção, cada migration é aplicada **uma por vez, pelo nome**, com `apply_migration` (MCP do Supabase). O
  Supabase grava em `supabase_migrations.schema_migrations` a **hora real da aplicação** como versão. Exemplo:
  `ordena_0047_nexa_commercial_base` está registrada como `20261221154834`, e o arquivo tem `20261227010000`.
- Os arquivos da 0001 à 0016 foram renomeados para as versões registradas. Da 0017 em diante, **as versões dos
  arquivos não batem com as registradas**. O que identifica cada migration é o nome `ordena_NNNN_*`.
- Consequência: **não rode `supabase db push` neste projeto.** Ele compara pela versão e trataria da 0017 à 0047 como
  pendentes, tentando aplicá-las de novo. Continue publicando pelo nome, em ordem de `NNNN`, e confira com
  `list_migrations` antes e depois.
- No repositório, a versão do arquivo só define a **ordem** em que o `test:db` (e um banco novo) aplica os arquivos.
  Por isso, ela precisa crescer junto com o `NNNN`. Ela já está à frente do calendário, então a data de hoje ou um
  `supabase migration new` geraria uma versão **menor** que a última, e a migration rodaria fora de ordem no teste.
  Daí a regra do contador.
- Alinhar as versões dos arquivos da 0017 à 0047 com as registradas (como já foi feito com as primeiras) é uma tarefa
  separada. Ela mexe em nomes de arquivos que outros branches também têm e não foi feita aqui.

## Como criar

```bash
node scripts/new-migration.mjs minha_mudanca
```

O script confere a pasta (padrão, ordem, colisões com as reservas). Se estiver tudo certo, cria o arquivo vazio com o
próximo nome. Ele **não aplica nada**: nem no banco local nem em produção.

## Reservas (branches ainda não integrados ao `main`)

| Número | Versão | Branch | Migration |
|---|---|---|---|
| 0048 | 20261228010000 | `feat/nexa-wave-3` | `nexa_whatsapp_ai_core` |
| 0049 | 20261229010000 | `feat/nexa-wave-3` | `nexa_inbox_orders` |
| 0050 | 20261230010000 | `feat/nexa-wave-3` | `nexa_highlight` |

Esses números e versões não podem ser usados por outra migration. Quando o NEXA for integrado, os arquivos chegam com
exatamente esses nomes, e o teste aceita. A 0051 fica depois deles na ordem dos arquivos. Em produção, a ordem de
aplicação é a da publicação: a 0051 **não depende** de nada das 0048–0050 (as funções que ela recria não são tocadas
pelo NEXA). Por isso, pode ser publicada antes ou depois delas.

Novas reservas entram em `RESERVED`, em `scripts/migrations.mjs`, e nesta tabela.

## Antes de publicar

1. `npm run -s test:db`: aplica todas as migrations num Postgres local descartável e roda as asserções.
2. `npx vitest run src/lib/migrations.test.ts`.
3. Publicação em produção só com autorização explícita do proprietário.
