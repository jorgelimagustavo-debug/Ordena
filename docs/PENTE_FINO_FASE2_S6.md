# Pente-fino, fase 2 — S6: convite de funcionário (`staff-invite`)

Branch `fix/s6-staff-invite-limits`, a partir do `main` `8a3bf84`. **Não publicado**: a migration 0052 não foi aplicada
em produção e a Edge Function não foi reimplantada.

## Problema (auditoria de 22/12/2026)

1. **Sem limite de taxa.** Quem tem `employees.manage` podia disparar convites sem parar. Os e-mails do Auth usam uma
   cota única do projeto, a mesma da confirmação de cadastro e da recuperação de senha de **todas** as lojas.
2. **Conta órfã.** Se o vínculo (`service_add_member`) falhasse depois do convite, a conta ficava criada sem loja, e o
   mesmo e-mail não podia ser convidado de novo (409). Em produção havia 0 casos em 22/12.

## Correção

- **Migration `20270101010000_ordena_0052_staff_invite_limits.sql`** (aditiva): tabela `private.staff_invites` e as
  funções `service_reserve_staff_invite` / `service_finish_staff_invite`, só para a chave de serviço. Ver
  `docs/DATABASE_SCHEMA.md`.
- **Limite:** 10 convites por hora e 30 por dia **por estabelecimento** (janelas móveis de 60 min e 24 h). Toda
  tentativa que chega ao envio conta, mesmo se o Auth recusar o e-mail depois, para que erros repetidos não virem uma
  forma de contornar o limite. Recusas anteriores (sem login, sem permissão, e-mail inválido, plano) não gastam vaga.
  Duas chamadas ao mesmo tempo não passam juntas do limite (trava por loja). Quem já tem conta continua sendo
  adicionado na hora por `add_member`, sem e-mail e sem limite.
- **Edge Function `staff-invite`:** reserva a vaga antes do e-mail; no limite responde **429** com `Retry-After`
  (cabeçalho exposto ao navegador) e não envia nada. Se o vínculo falhar, pergunta ao banco se pode apagar a conta e só
  então chama `auth.admin.deleteUser`. Uma conta que já existia, já entrou ou tem vínculo com qualquer loja **nunca** é
  apagada. Se a exclusão falhar, registra no log sem e-mail nem segredo e responde 400 do mesmo jeito.
- **Tela Equipe:** no 429 mostra "Esta loja atingiu o limite de convites por e-mail (10 por hora e 30 por dia). Tente
  de novo em N minutos/horas. Quem já tem conta no ORDENA pode ser adicionado agora mesmo." e mantém o formulário
  preenchido.

## Testes

| Comando | O que cobre |
|---|---|
| `npm run test:db` (`supabase/tests/99_staff_invite_limits.sql`, 41 asserções) | acesso só da chave de serviço; permissão no banco (atendente, gerente padrão, outra loja, recurso desligado); 10/h e 30/dia; isolamento entre lojas; concorrência real com duas conexões (dblink); limpeza de 7 dias; regras de quando a conta pode ser apagada |
| `npm run test:invite` (`scripts/staff-invite-sim/run.mjs`, 30 verificações) | código real da função em Node contra o banco local, com o Auth simulado: caminho feliz, 401/403/400, desfazer a conta e convidar de novo, conta antiga preservada, 409, falha ao apagar, 429 com `Retry-After` e CORS, isolamento, 30/dia |
| `node scripts/ui-mock/equipe-convite.mjs <pasta>` (14 verificações) | app compilado no navegador, Supabase simulado: "Convite enviado", mensagem do 429 com tempo de espera (computador e celular), 400 desfeito |
| `npx vitest run src/lib/team.test.ts` | textos de erro do convite e `waitText` |

## Para publicar (depende de autorização)

1. Aplicar **só** a 0052 com `apply_migration` (nunca `supabase db push`), conferindo antes que a última migration de
   produção é a 0051 (`20261222145859`).
2. Reimplantar **só** a `staff-invite` a partir do `main`. Ordem: migration primeiro, função depois. Sem a 0052 a
   função nova responde 400 em todo convite por e-mail.
3. Conferir: `OPTIONS` com CORS, um convite numa loja de QA (exige SMTP funcionando, L1) e as linhas em
   `private.staff_invites`.

**Reverter:** reimplantar a versão anterior da função (v16) e, se quiser, `drop function public.service_finish_staff_invite(uuid, uuid, text);
drop function public.service_reserve_staff_invite(uuid, uuid); drop table private.staff_invites;` (nada existente
depende delas).
