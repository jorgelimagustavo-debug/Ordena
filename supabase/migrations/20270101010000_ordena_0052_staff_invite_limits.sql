-- =============================================================================
-- ORDENA 0052 — staff invite limits (pente-fino Fase 2, S6)
-- =============================================================================
-- Aditiva. Não altera tabelas, funções, políticas nem dados existentes.
--
-- 1. Limite de convites por e-mail por estabelecimento: 10 por hora e 30 por dia (janelas móveis de 60 min e
--    24 h). Toda tentativa que chega ao envio conta, mesmo se o e-mail for recusado depois, para que ninguém
--    consiga gastar a cota de e-mails do projeto (que também serve à confirmação de cadastro e à recuperação
--    de senha de todas as lojas).
-- 2. Desfazer o convite quando o vínculo falha: a Edge Function staff-invite pergunta ao banco se a conta
--    recém-criada pode ser apagada. Só pode quando ela foi criada depois da reserva deste convite, nunca entrou
--    e não tem vínculo com nenhum estabelecimento. Assim uma conta que já existia ou já foi usada nunca é apagada.
--
-- As duas funções são só da chave de serviço (a Edge Function, depois de validar o chamador); ninguém do
-- navegador consegue chamá-las. A tabela fica no schema private (fora da API) e não guarda e-mail.

create table private.staff_invites (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  actor_id    uuid not null,
  user_id     uuid,
  status      text not null default 'reserved'
              check (status in ('reserved', 'linked', 'failed', 'rolled_back', 'kept')),
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
comment on table private.staff_invites is
  'Convites de funcionário por e-mail (staff-invite): limite por estabelecimento e desfazer a conta quando o vínculo falha. Sem e-mail; linhas com mais de 7 dias são apagadas na reserva seguinte da mesma loja.';
create index staff_invites_tenant_created_idx on private.staff_invites (tenant_id, created_at desc);
alter table private.staff_invites enable row level security;
revoke all on table private.staff_invites from public, anon, authenticated;

-- Reserva uma vaga de convite. Recusa (allowed=false) quando a loja já chegou a 10 na última hora ou 30 nas
-- últimas 24 h, dizendo em quantos segundos abre a próxima vaga. A permissão é conferida de novo aqui
-- (employees.manage + recurso do plano), com a identidade de quem convida.
create or replace function public.service_reserve_staff_invite(p_tenant uuid, p_actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_hour constant int := 10;
  c_day  constant int := 30;
  v_hour int; v_day int; v_wait numeric; v_id uuid;
begin
  if p_tenant is null or p_actor is null then raise exception 'Dados inválidos' using errcode = '22023'; end if;
  perform set_config('request.jwt.claim.sub', p_actor::text, true);
  perform private.require_can(p_tenant, 'employees.manage');

  -- uma reserva por vez por loja: duas chamadas simultâneas não passam do limite juntas
  perform pg_advisory_xact_lock(hashtextextended('ordena.staff_invite:' || p_tenant::text, 0));
  delete from private.staff_invites where tenant_id = p_tenant and created_at < now() - interval '7 days';

  select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
    into v_hour, v_day
    from private.staff_invites where tenant_id = p_tenant and created_at > now() - interval '24 hours';

  if v_day >= c_day then
    select extract(epoch from (min(created_at) + interval '24 hours' - now())) into v_wait
      from (select created_at from private.staff_invites
             where tenant_id = p_tenant and created_at > now() - interval '24 hours'
             order by created_at desc limit c_day) x;
    return jsonb_build_object('allowed', false, 'reason', 'day', 'limit', c_day, 'retry_after', greatest(1, ceil(v_wait))::int);
  end if;
  if v_hour >= c_hour then
    select extract(epoch from (min(created_at) + interval '1 hour' - now())) into v_wait
      from (select created_at from private.staff_invites
             where tenant_id = p_tenant and created_at > now() - interval '1 hour'
             order by created_at desc limit c_hour) x;
    return jsonb_build_object('allowed', false, 'reason', 'hour', 'limit', c_hour, 'retry_after', greatest(1, ceil(v_wait))::int);
  end if;

  insert into private.staff_invites (tenant_id, actor_id) values (p_tenant, p_actor) returning id into v_id;
  return jsonb_build_object('allowed', true, 'reservation_id', v_id);
end $$;

-- Fecha a reserva com o resultado. p_outcome:
--   'linked'      a conta foi vinculada à loja;
--   'failed'      o convite não foi enviado (e-mail recusado pelo Auth);
--   'rolled_back' o convite saiu mas o vínculo falhou: devolve true só se a conta pode ser apagada com
--                 segurança (criada depois desta reserva, nunca entrou, sem vínculo com nenhuma loja).
--                 Se não puder, registra 'kept' e devolve false.
-- Cada reserva só é fechada uma vez.
create or replace function public.service_finish_staff_invite(p_reservation uuid, p_user uuid, p_outcome text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_inv private.staff_invites; v_safe boolean := false;
begin
  if p_outcome not in ('linked', 'failed', 'rolled_back') then raise exception 'Resultado inválido' using errcode = '22023'; end if;
  select * into v_inv from private.staff_invites where id = p_reservation for update;
  if v_inv.id is null or v_inv.status <> 'reserved' then raise exception 'Reserva de convite inválida' using errcode = '22023'; end if;

  if p_outcome = 'rolled_back' then
    v_safe := p_user is not null and exists (
      select 1 from auth.users u
       where u.id = p_user
         and u.created_at >= v_inv.created_at
         and u.last_sign_in_at is null
         and not exists (select 1 from public.tenant_users tu where tu.user_id = u.id));
  end if;

  update private.staff_invites
     set status = case when p_outcome = 'rolled_back' and not v_safe then 'kept' else p_outcome end,
         user_id = p_user, finished_at = now()
   where id = p_reservation;
  return v_safe;
end $$;

revoke all on function public.service_reserve_staff_invite(uuid, uuid) from public, anon, authenticated;
revoke all on function public.service_finish_staff_invite(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.service_reserve_staff_invite(uuid, uuid) to service_role;
grant execute on function public.service_finish_staff_invite(uuid, uuid, text) to service_role;
