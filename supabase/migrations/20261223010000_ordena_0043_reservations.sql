-- =============================================================================
-- ORDENA — Migration 0043: Reservas de Mesa (ORDENA Comandas, fase 1.5)
-- Estritamente aditiva, sobre as mesas do Garçom Mesa / Comandas (0034, 0035, 0042):
--   * table_reservations: reserva de uma mesa do salão num dia e horário, com cliente (nome,
--     e-mail e telefone opcionais; o telefone só LIGA a um cliente já cadastrado no CRM, nunca
--     cria cadastro), pessoas, observação e situação (confirmada, sentou, não veio, cancelada);
--   * reservation_settings: duração da reserva, intervalo entre horários e antecedência máxima
--     (sem linha = padrão 120 min, 30 min e 60 dias). Tabela própria: tenant_settings não muda;
--   * horários oferecidos = horário de funcionamento da loja, no FUSO DA LOJA (tenants.timezone),
--     só no futuro e só com mesa livre que comporte as pessoas;
--   * trava de conflito no banco: advisory lock por loja + checagem de sobreposição num gatilho,
--     valendo para qualquer gravação (sem extensão nova);
--   * "Sentar": converte a reserva numa comanda aberta da mesa (mesmo caminho do open_service);
--   * delete_dining_table passa a recusar mesa com reserva (mesmas chaves de antes).
-- Sem permissão nova e sem recurso novo de plano: ver = tables.view, criar/sentar/cancelar =
-- tables.create, configurar = tables.manage. O garçom vê as reservas sem telefone e sem e-mail
-- (contato só para quem tem customers.view). Nenhum e-mail ou WhatsApp é enviado: a tela só
-- oferece o link wa.me para a equipe abrir, se quiser.
-- Nenhuma tabela, coluna, índice ou política existente é alterada ou removida.
-- =============================================================================

-- 1. Configuração (opcional) ---------------------------------------------------------------------
create table public.reservation_settings (
  tenant_id       uuid primary key references public.tenants(id) on delete cascade,
  duration_min    int not null default 120 check (duration_min between 30 and 360),
  slot_min        int not null default 30 check (slot_min in (15, 30, 60)),
  max_days_ahead  int not null default 60 check (max_days_ahead between 1 and 180),
  updated_at      timestamptz not null default now()
);
comment on table public.reservation_settings is 'Reservas de Mesa: duração, intervalo entre horários e antecedência máxima. Sem linha = padrão.';

-- 2. Reservas --------------------------------------------------------------------------------------
create table public.table_reservations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  table_id        uuid not null,
  customer_name   text not null check (length(trim(customer_name)) between 1 and 120),
  customer_email  text check (customer_email is null or (length(customer_email) <= 254 and customer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  customer_phone  text check (customer_phone is null or customer_phone ~ '^[0-9]{10,15}$'),
  customer_id     uuid,
  guests          int not null check (guests between 1 and 99),
  starts_at       timestamptz not null,
  ends_at         timestamptz not null,
  status          text not null default 'booked' check (status in ('booked', 'seated', 'no_show', 'cancelled')),
  notes           text check (notes is null or length(notes) <= 500),
  session_id      uuid,
  created_by      uuid references auth.users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  seated_at       timestamptz,
  cancelled_at    timestamptz,
  unique (tenant_id, id),
  check (ends_at > starts_at),
  foreign key (tenant_id, table_id) references public.dining_tables(tenant_id, id),
  foreign key (tenant_id, customer_id) references public.customers(tenant_id, id) on delete set null (customer_id),
  foreign key (tenant_id, session_id) references public.table_sessions(tenant_id, id) on delete set null (session_id)
);
create index table_reservations_day_idx on public.table_reservations(tenant_id, starts_at);
create index table_reservations_booked_idx on public.table_reservations(tenant_id, table_id, starts_at) where status = 'booked';
comment on table public.table_reservations is 'Reservas de Mesa (ORDENA Comandas 1.5). Contato do cliente só para quem pode ver clientes.';

create trigger table_reservations_tenant_immutable before update on public.table_reservations
  for each row execute function private.prevent_tenant_change();

-- Trava de conflito: duas reservas confirmadas nunca se sobrepõem na mesma mesa, mesmo com
-- gravações simultâneas (o advisory lock por loja serializa as checagens até o commit).
create or replace function private.table_reservations_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  if new.status = 'booked' and (tg_op = 'INSERT'
       or (new.table_id, new.starts_at, new.ends_at, new.status) is distinct from (old.table_id, old.starts_at, old.ends_at, old.status)) then
    perform pg_advisory_xact_lock(hashtextextended('ordena.reservations.' || new.tenant_id::text, 0));
    if exists (select 1 from public.table_reservations r
                where r.tenant_id = new.tenant_id and r.table_id = new.table_id and r.status = 'booked' and r.id <> new.id
                  and r.starts_at < new.ends_at and new.starts_at < r.ends_at) then
      raise exception 'Esta mesa já está reservada neste horário' using errcode = '23P01';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.table_reservations_guard() from public, anon, authenticated;
create trigger table_reservations_guard before insert or update on public.table_reservations
  for each row execute function private.table_reservations_guard();

-- 3. RLS -----------------------------------------------------------------------------------------
alter table public.reservation_settings enable row level security;
alter table public.table_reservations enable row level security;

create policy reservation_settings_select on public.reservation_settings for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view'));
-- leitura direta da reserva (com contato) só para quem vê mesas E clientes; a equipe usa reservations_day
create policy table_reservations_select on public.table_reservations for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view') and private.has_permission(tenant_id, 'customers.view'));
-- gravação só pelas funções abaixo (sem INSERT/UPDATE/DELETE direto)

revoke all on public.reservation_settings, public.table_reservations from public, anon, authenticated;
grant select on public.reservation_settings, public.table_reservations to authenticated;
grant all on public.reservation_settings, public.table_reservations to service_role;

-- 4. Funções auxiliares ----------------------------------------------------------------------------

create or replace function private.reservation_config(p_tenant uuid,
  out tz text, out duration_min int, out slot_min int, out max_days_ahead int, out today date)
language plpgsql stable security definer set search_path = '' as $$
begin
  select coalesce(t.timezone, 'America/Sao_Paulo') into tz from public.tenants t where t.id = p_tenant;
  tz := coalesce(tz, 'America/Sao_Paulo');
  select s.duration_min, s.slot_min, s.max_days_ahead into duration_min, slot_min, max_days_ahead
    from public.reservation_settings s where s.tenant_id = p_tenant;
  duration_min := coalesce(duration_min, 120); slot_min := coalesce(slot_min, 30); max_days_ahead := coalesce(max_days_ahead, 60);
  today := (now() at time zone tz)::date;
end $$;
revoke all on function private.reservation_config(uuid) from public, anon, authenticated;

-- Faixas de funcionamento de um dia ({"mon":[["18:00","23:00"]]}). Loja sem horários = 11:00 às 23:00.
create or replace function private.reservation_day_ranges(p_tenant uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_h jsonb; v_key text := (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from p_date)::int + 1];
begin
  select s.opening_hours into v_h from public.tenant_settings s where s.tenant_id = p_tenant;
  if v_h is null or v_h = '{}'::jsonb or jsonb_typeof(v_h) <> 'object' then return '[["11:00","23:00"]]'::jsonb; end if;
  if jsonb_typeof(v_h->v_key) is distinct from 'array' then return '[]'::jsonb; end if;
  return v_h->v_key;
end $$;
revoke all on function private.reservation_day_ranges(uuid, date) from public, anon, authenticated;

-- Horários do dia no fuso da loja (só futuros e dentro da antecedência máxima). Faixa que
-- atravessa a meia-noite continua no dia seguinte, mas pertence ao dia escolhido.
create or replace function private.reservation_slot_list(p_tenant uuid, p_date date)
returns table(slot text, starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare c record; v_r jsonb; v_s time; v_e time; v_from timestamp; v_to timestamp;
begin
  select * into c from private.reservation_config(p_tenant);
  if p_date is null or p_date < c.today or p_date > c.today + c.max_days_ahead then return; end if;
  for v_r in select * from jsonb_array_elements(private.reservation_day_ranges(p_tenant, p_date)) loop
    continue when jsonb_typeof(v_r) <> 'array'
      or coalesce(v_r->>0, '') !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' or coalesce(v_r->>1, '') !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$';
    v_s := (v_r->>0)::time; v_e := (v_r->>1)::time;
    v_from := p_date + v_s; v_to := p_date + v_e;
    if v_e <= v_s then v_to := v_to + interval '1 day'; end if;
    return query
      select to_char(g, 'HH24:MI'), g at time zone c.tz, (g at time zone c.tz) + make_interval(mins => c.duration_min)
        from generate_series(v_from, v_to - make_interval(mins => c.slot_min), make_interval(mins => c.slot_min)) g
       where (g at time zone c.tz) > now();
  end loop;
end $$;
revoke all on function private.reservation_slot_list(uuid, date) from public, anon, authenticated;

-- Mesas do salão livres no intervalo, que comportam as pessoas (sem lugares cadastrados = aceita),
-- da menor para a maior. p_exclude ignora a própria reserva numa edição.
create or replace function private.reservation_free_tables(p_tenant uuid, p_starts timestamptz, p_ends timestamptz,
                                                           p_guests int, p_exclude uuid default null)
returns table(id uuid, label text, capacity int, sector_name text, ord bigint)
language sql stable security definer set search_path = '' as $$
  select dt.id, dt.label, dt.capacity, (select s.name from public.dining_sectors s where s.id = dt.sector_id),
         row_number() over (order by dt.capacity nulls last, dt.sort_order, dt.label)
    from public.dining_tables dt
   where dt.tenant_id = p_tenant and dt.kind = 'table' and dt.is_active
     and (dt.capacity is null or dt.capacity >= p_guests)
     and not exists (select 1 from public.table_reservations r
                      where r.tenant_id = dt.tenant_id and r.table_id = dt.id and r.status = 'booked'
                        and (p_exclude is null or r.id <> p_exclude)
                        and r.starts_at < p_ends and p_starts < r.ends_at)
   order by 5;
$$;
revoke all on function private.reservation_free_tables(uuid, timestamptz, timestamptz, int, uuid) from public, anon, authenticated;

-- 5. Funções públicas -----------------------------------------------------------------------------

-- Horários livres de um dia para N pessoas, cada um com as mesas livres (a primeira é a escolha
-- automática). reason: 'out_of_range' (antes de hoje ou além da antecedência), 'closed' (a loja não
-- abre nesse dia), 'full' (sem mesa livre), null quando há horários.
create or replace function public.reservation_slots(p_tenant uuid, p_date date, p_guests int, p_exclude uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v_slots jsonb; v_reason text;
begin
  perform private.require_can(p_tenant, 'tables.create');
  if p_guests is null or p_guests < 1 or p_guests > 99 then raise exception 'Número de pessoas inválido' using errcode = '22023'; end if;
  select * into c from private.reservation_config(p_tenant);
  select coalesce(jsonb_agg(jsonb_build_object('time', s.slot, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'tables', ft.tables)
                            order by s.starts_at), '[]'::jsonb)
    into v_slots
    from (select distinct on (l.starts_at) l.* from private.reservation_slot_list(p_tenant, p_date) l order by l.starts_at) s
    cross join lateral (select jsonb_agg(jsonb_build_object('id', f.id, 'label', f.label, 'capacity', f.capacity, 'sector_name', f.sector_name)
                                         order by f.ord) tables
                          from private.reservation_free_tables(p_tenant, s.starts_at, s.ends_at, p_guests, p_exclude) f) ft
   where ft.tables is not null;
  if jsonb_array_length(v_slots) = 0 then
    v_reason := case when p_date is null or p_date < c.today or p_date > c.today + c.max_days_ahead then 'out_of_range'
                     when jsonb_array_length(private.reservation_day_ranges(p_tenant, p_date)) = 0 then 'closed'
                     else 'full' end;
  end if;
  return jsonb_build_object('date', p_date, 'guests', p_guests, 'timezone', c.tz, 'today', c.today,
                            'max_date', c.today + c.max_days_ahead, 'duration_min', c.duration_min,
                            'slots', v_slots, 'reason', v_reason);
end $$;

-- Criar (p_id nulo) ou alterar uma reserva confirmada. O horário precisa ser um dos livres do dia;
-- mesa nula = automática (a menor mesa livre que comporta). Na edição, contato nulo = mantém e
-- texto vazio = apaga; horário igual ao atual é aceito mesmo que já tenha passado.
create or replace function public.save_reservation(p_tenant uuid, p_customer_name text, p_guests int, p_date date, p_time text,
                                                   p_table uuid default null, p_customer_phone text default null,
                                                   p_customer_email text default null, p_notes text default null,
                                                   p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; v_r public.table_reservations; v_name text; v_phone text; v_email text; v_cust uuid;
  v_starts timestamptz; v_ends timestamptz; v_table uuid; v_label text; v_same boolean := false;
begin
  perform private.require_can(p_tenant, 'tables.create');
  v_name := nullif(trim(regexp_replace(coalesce(p_customer_name, ''), '\s+', ' ', 'g')), '');
  if v_name is null then raise exception 'Informe o nome do cliente' using errcode = '22023'; end if;
  if length(v_name) > 120 then raise exception 'Nome do cliente muito longo' using errcode = '22023'; end if;
  if p_guests is null or p_guests < 1 or p_guests > 99 then raise exception 'Número de pessoas inválido' using errcode = '22023'; end if;
  if p_date is null or p_time is null or p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Escolha o dia e um horário livre' using errcode = '22023';
  end if;
  if p_notes is not null and length(p_notes) > 500 then raise exception 'Observação muito longa' using errcode = '22023'; end if;
  select * into c from private.reservation_config(p_tenant);
  perform pg_advisory_xact_lock(hashtextextended('ordena.reservations.' || p_tenant::text, 0));

  if p_id is not null then
    select * into v_r from public.table_reservations where id = p_id and tenant_id = p_tenant for update;
    if v_r.id is null then raise exception 'Reserva não encontrada' using errcode = 'P0002'; end if;
    if v_r.status <> 'booked' then raise exception 'Só reservas confirmadas podem ser alteradas' using errcode = '22023'; end if;
  end if;

  if p_customer_phone is not null then
    v_phone := private.normalize_phone(p_customer_phone);
    if v_phone is not null and v_phone !~ '^[0-9]{10,15}$' then
      raise exception 'Telefone inválido: informe DDD e número' using errcode = '22023';
    end if;
  elsif p_id is not null then
    v_phone := v_r.customer_phone;
  end if;
  if p_customer_email is not null then
    v_email := nullif(lower(trim(p_customer_email)), '');
    if v_email is not null and (length(v_email) > 254 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
      raise exception 'E-mail inválido' using errcode = '22023';
    end if;
  elsif p_id is not null then
    v_email := v_r.customer_email;
  end if;
  if v_phone is not null then
    select id into v_cust from public.customers where tenant_id = p_tenant and phone in (v_phone, regexp_replace(v_phone, '^55', ''))
     order by phone = v_phone desc limit 1;
  end if;

  if p_id is not null and to_char(v_r.starts_at at time zone c.tz, 'YYYY-MM-DD HH24:MI') = to_char(p_date, 'YYYY-MM-DD') || ' ' || p_time then
    v_same := true; v_starts := v_r.starts_at; v_ends := v_r.ends_at;
  else
    select s.starts_at, s.ends_at into v_starts, v_ends from private.reservation_slot_list(p_tenant, p_date) s
     where s.slot = p_time order by s.starts_at limit 1;
    if v_starts is null then raise exception 'Horário indisponível. Escolha um dos horários livres.' using errcode = '22023'; end if;
  end if;

  if p_table is not null then
    if not exists (select 1 from public.dining_tables where id = p_table and tenant_id = p_tenant and kind = 'table') then
      raise exception 'Mesa não encontrada' using errcode = 'P0002';
    end if;
    select f.id, f.label into v_table, v_label from private.reservation_free_tables(p_tenant, v_starts, v_ends, p_guests, p_id) f where f.id = p_table;
    if v_table is null then
      raise exception 'Esta mesa não está livre neste horário ou não comporta % pessoas', p_guests using errcode = '23P01';
    end if;
  else
    -- na edição, a mesa atual continua sendo a preferida se ainda servir
    select f.id, f.label into v_table, v_label from private.reservation_free_tables(p_tenant, v_starts, v_ends, p_guests, p_id) f
     order by (f.id = v_r.table_id) is true desc, f.ord limit 1;
    if v_table is null then
      raise exception 'Nenhuma mesa livre neste horário para % pessoas', p_guests using errcode = '23P01';
    end if;
  end if;

  if p_id is null then
    insert into public.table_reservations(tenant_id, table_id, customer_name, customer_email, customer_phone, customer_id,
                                          guests, starts_at, ends_at, notes, created_by)
    values (p_tenant, v_table, v_name, v_email, v_phone, v_cust, p_guests, v_starts, v_ends, nullif(trim(p_notes), ''), auth.uid())
    returning * into v_r;
  else
    update public.table_reservations set table_id = v_table, customer_name = v_name, customer_email = v_email,
           customer_phone = v_phone, customer_id = v_cust, guests = p_guests, starts_at = v_starts, ends_at = v_ends,
           notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
     where id = v_r.id returning * into v_r;
  end if;
  return jsonb_build_object('id', v_r.id, 'table_id', v_table, 'table_label', v_label, 'starts_at', v_r.starts_at,
                            'ends_at', v_r.ends_at, 'date', p_date, 'time', p_time);
end $$;

-- Cancelar, marcar "não veio" ou desfazer (volta a confirmada se a mesa continuar livre).
create or replace function public.set_reservation_status(p_id uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_reservations;
begin
  select * into v from public.table_reservations where id = p_id for update;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then raise exception 'Reserva não encontrada' using errcode = 'P0002'; end if;
  perform private.require_can(v.tenant_id, 'tables.create');
  if p_status is null or p_status not in ('booked', 'cancelled', 'no_show') then raise exception 'Situação inválida' using errcode = '22023'; end if;
  if v.status = 'seated' then raise exception 'O cliente já sentou: a reserva virou comanda' using errcode = '22023'; end if;
  if v.status = p_status then return jsonb_build_object('id', v.id, 'status', v.status); end if;
  if p_status = 'no_show' and now() < v.starts_at then
    raise exception 'Só dá para marcar "não veio" depois do horário da reserva' using errcode = '22023';
  end if;
  if p_status = 'booked' and v.ends_at < now() then
    raise exception 'O horário desta reserva já passou' using errcode = '22023';
  end if;
  update public.table_reservations set status = p_status,
         cancelled_at = case when p_status = 'cancelled' then now() end
   where id = v.id;
  return jsonb_build_object('id', v.id, 'status', p_status);
end $$;

-- Sentar: abre a comanda da mesa reservada (ou de outra mesa escolhida) com nome, telefone,
-- pessoas e observação da reserva. A partir de 3 h antes do horário até 3 h depois do fim.
create or replace function public.seat_reservation(p_id uuid, p_table uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_reservations; v_t public.dining_tables; v_session uuid;
begin
  select * into v from public.table_reservations where id = p_id for update;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then raise exception 'Reserva não encontrada' using errcode = 'P0002'; end if;
  perform private.require_can(v.tenant_id, 'tables.create');
  if v.status <> 'booked' then raise exception 'Esta reserva não está mais confirmada' using errcode = '22023'; end if;
  if now() < v.starts_at - interval '3 hours' then
    raise exception 'Ainda é cedo: dá para sentar a partir de 3 horas antes do horário da reserva' using errcode = '22023';
  end if;
  if now() > v.ends_at + interval '3 hours' then
    raise exception 'O horário desta reserva já passou: marque "não veio" ou crie uma nova' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ordena.reservations.' || v.tenant_id::text, 0));
  select * into v_t from public.dining_tables where id = coalesce(p_table, v.table_id) and tenant_id = v.tenant_id for update;
  if v_t.id is null then raise exception 'Mesa não encontrada' using errcode = 'P0002'; end if;
  if v_t.kind <> 'table' or not v_t.is_active then raise exception '% não está disponível para sentar', v_t.label using errcode = '22023'; end if;
  if exists (select 1 from public.table_sessions where tenant_id = v.tenant_id and table_id = v_t.id and status = 'open') then
    raise exception '% ainda está ocupada. Feche a comanda ou escolha outra mesa.', v_t.label using errcode = '23505';
  end if;
  if v_t.id <> v.table_id and exists (select 1 from public.table_reservations r
       where r.tenant_id = v.tenant_id and r.table_id = v_t.id and r.status = 'booked' and r.id <> v.id
         and r.starts_at < v.ends_at and greatest(now(), v.starts_at) < r.ends_at) then
    raise exception '% tem outra reserva neste horário', v_t.label using errcode = '23P01';
  end if;
  v_session := private.open_session(v_t, v.guests, v.customer_name, v.customer_phone, null, v.notes);
  update public.table_reservations set status = 'seated', session_id = v_session, table_id = v_t.id, seated_at = now() where id = v.id;
  return jsonb_build_object('reservation_id', v.id, 'session_id', v_session, 'table_id', v_t.id, 'label', v_t.label);
end $$;

-- Reservas de um dia (fuso da loja), com a configuração. Contato só para quem pode ver clientes.
create or replace function public.reservations_day(p_tenant uuid, p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v_date date; v_contact boolean;
begin
  perform private.require_can(p_tenant, 'tables.view');
  select * into c from private.reservation_config(p_tenant);
  v_date := coalesce(p_date, c.today);
  v_contact := private.can_perm(p_tenant, 'customers.view');
  return jsonb_build_object(
    'date', v_date, 'today', c.today, 'timezone', c.tz, 'max_date', c.today + c.max_days_ahead,
    'settings', jsonb_build_object('duration_min', c.duration_min, 'slot_min', c.slot_min, 'max_days_ahead', c.max_days_ahead),
    'can_contact', v_contact, 'can_create', private.can_perm(p_tenant, 'tables.create'), 'can_manage', private.can_perm(p_tenant, 'tables.manage'),
    'reservations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'status', r.status, 'time', to_char(r.starts_at at time zone c.tz, 'HH24:MI'),
               'end_time', to_char(r.ends_at at time zone c.tz, 'HH24:MI'),
               'date', (r.starts_at at time zone c.tz)::date, 'starts_at', r.starts_at, 'ends_at', r.ends_at,
               'table_id', r.table_id, 'table_label', dt.label, 'table_capacity', dt.capacity,
               'guests', r.guests, 'customer_name', r.customer_name,
               'customer_phone', case when v_contact then r.customer_phone end,
               'customer_email', case when v_contact then r.customer_email end,
               'customer_linked', r.customer_id is not null, 'notes', r.notes, 'session_id', r.session_id,
               'table_busy', exists (select 1 from public.table_sessions ts where ts.tenant_id = r.tenant_id and ts.table_id = r.table_id and ts.status = 'open'),
               'late', r.status = 'booked' and now() > r.starts_at + interval '15 minutes',
               'can_seat', r.status = 'booked' and now() >= r.starts_at - interval '3 hours' and now() <= r.ends_at + interval '3 hours')
             order by r.starts_at, dt.label)
        from public.table_reservations r
        join public.dining_tables dt on dt.id = r.table_id
       where r.tenant_id = p_tenant
         and r.starts_at >= (v_date::timestamp at time zone c.tz)
         and r.starts_at < ((v_date + 1)::timestamp at time zone c.tz)), '[]'::jsonb));
end $$;

-- Duração, intervalo e antecedência (gerente/proprietário).
create or replace function public.save_reservation_settings(p_tenant uuid, p_duration_min int, p_slot_min int, p_max_days_ahead int)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'tables.manage');
  if p_duration_min is null or p_duration_min < 30 or p_duration_min > 360 then raise exception 'Duração de 30 a 360 minutos' using errcode = '22023'; end if;
  if p_slot_min is null or p_slot_min not in (15, 30, 60) then raise exception 'Intervalo de 15, 30 ou 60 minutos' using errcode = '22023'; end if;
  if p_max_days_ahead is null or p_max_days_ahead < 1 or p_max_days_ahead > 180 then raise exception 'Antecedência de 1 a 180 dias' using errcode = '22023'; end if;
  insert into public.reservation_settings(tenant_id, duration_min, slot_min, max_days_ahead)
  values (p_tenant, p_duration_min, p_slot_min, p_max_days_ahead)
  on conflict (tenant_id) do update set duration_min = excluded.duration_min, slot_min = excluded.slot_min,
    max_days_ahead = excluded.max_days_ahead, updated_at = now();
  return jsonb_build_object('duration_min', p_duration_min, 'slot_min', p_slot_min, 'max_days_ahead', p_max_days_ahead);
end $$;

-- Apagar mesa ou cartão SEM histórico e SEM reservas (cadastro errado). Com histórico, desative.
create or replace function public.delete_dining_table(p_table uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables;
begin
  select * into v_t from public.dining_tables where id = p_table for update;
  if v_t.id is null or not private.is_tenant_member(v_t.tenant_id) then
    raise exception 'Mesa não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v_t.tenant_id, 'tables.manage');
  if exists (select 1 from public.table_sessions where tenant_id = v_t.tenant_id and table_id = v_t.id) then
    raise exception '% já tem histórico de atendimento: desative em vez de apagar', v_t.label using errcode = '22023';
  end if;
  if exists (select 1 from public.table_reservations where tenant_id = v_t.tenant_id and table_id = v_t.id) then
    raise exception '% tem reservas: desative em vez de apagar', v_t.label using errcode = '22023';
  end if;
  delete from public.dining_tables where id = v_t.id;
  return jsonb_build_object('deleted', v_t.id);
end $$;

revoke all on function public.reservation_slots(uuid, date, int, uuid),
  public.save_reservation(uuid, text, int, date, text, uuid, text, text, text, uuid),
  public.set_reservation_status(uuid, text), public.seat_reservation(uuid, uuid),
  public.reservations_day(uuid, date), public.save_reservation_settings(uuid, int, int, int)
  from public, anon;
grant execute on function public.reservation_slots(uuid, date, int, uuid),
  public.save_reservation(uuid, text, int, date, text, uuid, text, text, text, uuid),
  public.set_reservation_status(uuid, text), public.seat_reservation(uuid, uuid),
  public.reservations_day(uuid, date), public.save_reservation_settings(uuid, int, int, int)
  to authenticated, service_role;
