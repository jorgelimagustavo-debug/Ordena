-- =============================================================================
-- ORDENA — Migration 0040: Contas a pagar (despesas recorrentes + pagamentos da equipe por cargo)
-- Escopo: liberado pelo recurso de plano `financial_management`, que já existe e já está ligado nos planos
-- BASIC, PRO e MASTER: nenhum plano, preço ou direito muda.
-- Aditiva:
--   * tabelas novas payroll_payees (quem recebe: membro da equipe, entregador ou pessoa sem login, com o cargo
--     de pagamento), payable_rules (regras de despesa recorrente ou de pagamento) e payables (as contas, uma
--     por regra e competência, com índice único: gerar de novo nunca duplica), com RLS desde a criação;
--   * 3 permissões novas do recurso financial_management (payables.view, payables.manage, payables.confirm),
--     separadas de financial.*; o papel de sistema "gerente" das lojas reais recebe as 3 (só inclusões;
--     a morge e as lojas de teste, como a teste-basic-d2b941, ficam de fora);
--   * funções novas (payables_*), com checagem de recurso + permissão e isolamento por loja;
--   * baixa de uma conta = uma despesa confirmada em financial_transactions; reabrir cancela essa despesa;
--   * geração idempotente das contas dos próximos 60 dias (ao abrir a tela e, quando houver pg_cron,
--     uma vez por dia).
-- Garçom é só um cargo de pagamento: nenhum papel de acesso novo.
-- Nada é apagado nem reescrito; nenhuma função, política, gatilho ou restrição existente muda.
-- Erros "não encontrado" usam PT404; validação 22023; falta de permissão 42501.
-- =============================================================================

-- 1. Quem recebe (sem duplicar o cadastro da equipe) ---------------------------------------------
create table if not exists public.payroll_payees (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  tenant_user_id  uuid,
  courier_id      uuid,
  name            text not null check (char_length(btrim(name)) between 2 and 80),
  job_title       text not null check (job_title in ('courier', 'cook', 'attendant', 'manager', 'waiter')),
  notes           text check (notes is null or char_length(notes) <= 200),
  is_active       boolean not null default true,
  created_by      uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, tenant_user_id),
  unique (tenant_id, courier_id),
  check (num_nonnulls(tenant_user_id, courier_id) <= 1),
  foreign key (tenant_id, tenant_user_id) references public.tenant_users(tenant_id, id) on delete set null (tenant_user_id),
  foreign key (tenant_id, courier_id) references public.couriers(tenant_id, id) on delete set null (courier_id)
);
comment on table public.payroll_payees is 'Contas a pagar: pessoas que recebem pagamento (cargo de pagamento). Liga a um membro da equipe ou entregador já cadastrado, sem duplicar o cadastro; nome próprio só para quem não tem cadastro.';
create index if not exists payroll_payees_tenant_idx on public.payroll_payees(tenant_id, is_active, name);
create index if not exists payroll_payees_created_by_ix on public.payroll_payees(created_by);
create trigger payroll_payees_touch before update on public.payroll_payees
  for each row execute function private.touch_updated_at();

-- 2. Regras (despesa recorrente ou pagamento da equipe) ----------------------------------------------
create table if not exists public.payable_rules (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  kind            text not null check (kind in ('expense', 'payroll')),
  category        text not null check (category in ('energia', 'agua', 'aluguel', 'internet', 'gas', 'telefone',
                                                    'fornecedor', 'impostos', 'manutencao', 'salario', 'outros')),
  description     text not null check (char_length(btrim(description)) between 2 and 80),
  supplier        text check (supplier is null or char_length(supplier) <= 80),
  payee_id        uuid,
  amount          numeric(14,2) not null check (amount > 0 and amount <= 10000000),
  frequency       text not null check (frequency in ('once', 'weekly', 'biweekly', 'monthly', 'yearly')),
  day_of_month    int check (day_of_month is null or day_of_month between 1 and 31),
  start_date      date not null,
  end_date        date,
  payment_method  text check (payment_method is null or payment_method in ('pix', 'cash', 'card', 'boleto', 'transfer', 'other')),
  notes           text check (notes is null or char_length(notes) <= 200),
  is_active       boolean not null default true,
  created_on      date not null,
  created_by      uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  check ((kind = 'payroll') = (payee_id is not null)),
  check (end_date is null or end_date >= start_date),
  check (frequency = 'monthly' or day_of_month is null),
  foreign key (tenant_id, payee_id) references public.payroll_payees(tenant_id, id)
);
comment on table public.payable_rules is 'Contas a pagar: regra de despesa recorrente (luz, água, aluguel, fornecedor...) ou de pagamento de uma pessoa da equipe. Desativar em vez de apagar.';
comment on column public.payable_rules.created_on is 'Dia (no fuso da loja) em que a regra foi criada: recorrências não geram contas anteriores a ele.';
create index if not exists payable_rules_tenant_idx on public.payable_rules(tenant_id, is_active);
create index if not exists payable_rules_payee_ix on public.payable_rules(tenant_id, payee_id) where payee_id is not null;
create index if not exists payable_rules_created_by_ix on public.payable_rules(created_by);
create trigger payable_rules_touch before update on public.payable_rules
  for each row execute function private.touch_updated_at();

-- 3. Contas (uma por regra e competência) ----------------------------------------------------------------
create table if not exists public.payables (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id) on delete cascade,
  rule_id                   uuid not null,
  kind                      text not null check (kind in ('expense', 'payroll')),
  category                  text not null,
  description               text not null,
  payee_id                  uuid,
  competence                date not null,
  due_date                  date not null,
  amount                    numeric(14,2) not null check (amount > 0 and amount <= 10000000),
  is_adjusted               boolean not null default false,
  status                    text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  payment_method            text check (payment_method is null or payment_method in ('pix', 'cash', 'card', 'boleto', 'transfer', 'other')),
  paid_at                   timestamptz,
  paid_by                   uuid references auth.users(id),
  financial_transaction_id  uuid references public.financial_transactions(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (tenant_id, id),
  unique (rule_id, competence),
  check ((status = 'paid') = (paid_at is not null)),
  foreign key (tenant_id, rule_id) references public.payable_rules(tenant_id, id),
  foreign key (tenant_id, payee_id) references public.payroll_payees(tenant_id, id)
);
comment on table public.payables is 'Contas a pagar: cada vencimento de uma regra. Única por (regra, competência). Baixa = despesa confirmada em financial_transactions.';
create index if not exists payables_tenant_due_idx on public.payables(tenant_id, status, due_date);
create index if not exists payables_payee_ix on public.payables(tenant_id, payee_id) where payee_id is not null;
create index if not exists payables_fin_ix on public.payables(financial_transaction_id) where financial_transaction_id is not null;
create index if not exists payables_paid_by_ix on public.payables(paid_by) where paid_by is not null;
create trigger payables_touch before update on public.payables
  for each row execute function private.touch_updated_at();

create trigger audit_payroll_payees after insert or update or delete on public.payroll_payees
  for each row execute function private.audit_row();
create trigger audit_payable_rules after insert or update or delete on public.payable_rules
  for each row execute function private.audit_row();
create trigger audit_payables after insert or update or delete on public.payables
  for each row execute function private.audit_row();

-- 4. Permissões (recurso financial_management, que já está em todos os planos) -------------------------
insert into public.permissions(key, module, action, feature_key, description, sort_order) values
  ('payables.view',    'contas_pagar', 'view',    'financial_management', 'Ver contas a pagar e pagamentos da equipe', 85),
  ('payables.manage',  'contas_pagar', 'manage',  'financial_management', 'Cadastrar despesas recorrentes e pagamentos da equipe', 86),
  ('payables.confirm', 'contas_pagar', 'confirm', 'financial_management', 'Dar baixa (marcar como paga) e reabrir contas', 87)
on conflict (key) do nothing;

insert into public.role_templates(base_role, permission_key) values
  ('manager', 'payables.view'), ('manager', 'payables.manage'), ('manager', 'payables.confirm')
on conflict do nothing;

-- Lojas existentes: o papel de sistema "gerente" recebe as mesmas 3 (só inclusões). A loja morge e as lojas de
-- teste (is_test, como a teste-basic-d2b941) ficam de fora; lojas novas recebem pelo modelo do gerente.
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, rt.permission_key
  from public.roles r
  join public.tenants t on t.id = r.tenant_id
  join public.role_templates rt on rt.base_role = r.base_role
   and rt.permission_key in ('payables.view', 'payables.manage', 'payables.confirm')
 where r.is_system and r.key = 'manager' and r.base_role = 'manager'
   and t.id <> '2ea6de69-6406-473a-b9bf-fef3956b01e7' and t.slug <> 'morge' and not t.is_test
on conflict do nothing;

-- 5. RLS: leitura com permissão; escrita só pelas funções abaixo ----------------------------------------
alter table public.payroll_payees enable row level security;
alter table public.payable_rules enable row level security;
alter table public.payables enable row level security;

create policy payroll_payees_select on public.payroll_payees for select to authenticated
  using (private.can_perm(tenant_id, 'payables.view'));
create policy payable_rules_select on public.payable_rules for select to authenticated
  using (private.can_perm(tenant_id, 'payables.view'));
create policy payables_select on public.payables for select to authenticated
  using (private.can_perm(tenant_id, 'payables.view'));

revoke all on public.payroll_payees, public.payable_rules, public.payables from public, anon, authenticated;
grant select on public.payroll_payees, public.payable_rules, public.payables to authenticated;
grant all on public.payroll_payees, public.payable_rules, public.payables to service_role;

-- 6. Regras de datas e geração ---------------------------------------------------------------------------
-- Dia de hoje no fuso da loja
create or replace function private.tenant_today(p_tenant uuid)
returns date language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select timezone from public.tenants where id = p_tenant), 'America/Sao_Paulo'))::date;
$$;

-- Vencimentos de uma regra entre p_from e p_until (inclusive). Mensal: dia escolhido (31 vira o último dia do mês).
-- Anual: mesmo dia e mês do início (29/02 vira 28/02). Semanal/quinzenal: a cada 7/14 dias a partir do início.
create or replace function private.payables_dates(p_frequency text, p_start date, p_day int, p_from date, p_until date)
returns setof date language plpgsql immutable set search_path = '' as $$
declare
  v_from date := greatest(p_start, p_from);
  v_step int; v_d date; v_m date; v_y int; v_day int; v_mon int; v_last int;
begin
  if p_until is null or v_from > p_until then return; end if;
  if p_frequency = 'once' then
    if p_start between p_from and p_until then return next p_start; end if;
  elsif p_frequency in ('weekly', 'biweekly') then
    v_step := case p_frequency when 'weekly' then 7 else 14 end;
    v_d := p_start + (ceil((v_from - p_start)::numeric / v_step))::int * v_step;
    while v_d <= p_until loop return next v_d; v_d := v_d + v_step; end loop;
  elsif p_frequency = 'monthly' then
    v_day := coalesce(p_day, extract(day from p_start)::int);
    v_m := date_trunc('month', v_from)::date;
    loop
      v_last := extract(day from (v_m + interval '1 month' - interval '1 day'))::int;
      v_d := v_m + (least(v_day, v_last) - 1);
      exit when v_d > p_until;
      if v_d >= v_from then return next v_d; end if;
      v_m := (v_m + interval '1 month')::date;
    end loop;
  elsif p_frequency = 'yearly' then
    v_day := extract(day from p_start)::int; v_mon := extract(month from p_start)::int;
    v_y := extract(year from v_from)::int;
    loop
      v_last := extract(day from (make_date(v_y, v_mon, 1) + interval '1 month' - interval '1 day'))::int;
      v_d := make_date(v_y, v_mon, least(v_day, v_last));
      exit when v_d > p_until;
      if v_d >= v_from then return next v_d; end if;
      v_y := v_y + 1;
    end loop;
  end if;
end $$;

-- Gera as contas dos próximos 60 dias das regras ativas de uma loja. Idempotente (índice único por regra e competência).
create or replace function private.payables_generate(p_tenant uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare v_today date := private.tenant_today(p_tenant); v_n int := 0; v_c int; r public.payable_rules;
begin
  for r in select * from public.payable_rules where tenant_id = p_tenant and is_active loop
    insert into public.payables(tenant_id, rule_id, kind, category, description, payee_id, competence, due_date, amount, payment_method)
    select r.tenant_id, r.id, r.kind, r.category, r.description, r.payee_id, d, d, r.amount, r.payment_method
      from private.payables_dates(r.frequency, r.start_date, r.day_of_month,
             case when r.frequency = 'once' then r.start_date else greatest(r.start_date, r.created_on) end,
             least(coalesce(r.end_date, v_today + 60), v_today + 60)) d
    on conflict (rule_id, competence) do nothing;
    get diagnostics v_c = row_count;
    v_n := v_n + v_c;
  end loop;
  return v_n;
end $$;

-- Rotina diária (pg_cron): todas as lojas com regra ativa e com o recurso financeiro liberado
create or replace function private.payables_generate_all()
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int := 0; v_t uuid;
begin
  for v_t in select distinct r.tenant_id from public.payable_rules r join public.tenants t on t.id = r.tenant_id
              where r.is_active and t.status <> 'cancelled' loop
    if private.has_feature(v_t, 'financial_management') then
      v_n := v_n + private.payables_generate(v_t);
    end if;
  end loop;
  return v_n;
end $$;

-- Remove as contas futuras ainda pendentes e não ajustadas de uma regra (são derivadas da regra e nunca foram pagas)
create or replace function private.payables_drop_future(p_rule uuid, p_today date)
returns void language sql security definer set search_path = '' as $$
  delete from public.payables where rule_id = p_rule and status = 'pending' and not is_adjusted and competence >= p_today;
$$;

-- Nome atual de quem recebe (do cadastro ligado, quando houver)
create or replace function private.payee_display_name(p public.payroll_payees)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select coalesce(nullif(btrim(tu.display_name), ''), nullif(btrim(pr.full_name), ''))
       from public.tenant_users tu left join public.profiles pr on pr.id = tu.user_id
      where tu.tenant_id = p.tenant_id and tu.id = p.tenant_user_id),
    (select nullif(btrim(c.name), '') from public.couriers c where c.tenant_id = p.tenant_id and c.id = p.courier_id),
    p.name);
$$;

-- 7. Funções do painel ---------------------------------------------------------------------------------
-- Visão geral: gera o que faltar e devolve contas (atrasadas + período), regras, pessoas e resumo.
create or replace function public.payables_overview(p_tenant uuid, p_from date default null, p_to date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_today date; v_from date; v_to date; v_manage boolean;
begin
  perform private.require_can(p_tenant, 'payables.view');
  perform private.payables_generate(p_tenant);
  v_today := private.tenant_today(p_tenant);
  v_from := coalesce(p_from, date_trunc('month', v_today)::date);
  v_to := coalesce(p_to, v_today + 60);
  if v_to < v_from or v_to - v_from > 400 then raise exception 'Período inválido' using errcode = '22023'; end if;
  v_manage := private.can_perm(p_tenant, 'payables.manage');
  return jsonb_build_object(
    'today', v_today, 'from', v_from, 'to', v_to,
    'bills', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', b.id, 'rule_id', b.rule_id, 'kind', b.kind, 'category', b.category, 'description', b.description,
          'supplier', r.supplier, 'payee_id', b.payee_id, 'payee_name', case when p.id is not null then private.payee_display_name(p) end,
          'job_title', p.job_title, 'competence', b.competence, 'due_date', b.due_date, 'amount', b.amount,
          'is_adjusted', b.is_adjusted, 'status', b.status, 'payment_method', b.payment_method, 'paid_at', b.paid_at,
          'financial_transaction_id', b.financial_transaction_id, 'frequency', r.frequency)
        order by b.due_date, b.description)
        from public.payables b
        join public.payable_rules r on r.tenant_id = b.tenant_id and r.id = b.rule_id
        left join public.payroll_payees p on p.tenant_id = b.tenant_id and p.id = b.payee_id
       where b.tenant_id = p_tenant
         and ((b.due_date between v_from and v_to) or (b.status = 'pending' and b.due_date < v_today))), '[]'::jsonb),
    'rules', coalesce((
      select jsonb_agg(to_jsonb(r) - 'tenant_id' - 'created_by' order by r.is_active desc, r.kind, r.description)
        from public.payable_rules r where r.tenant_id = p_tenant), '[]'::jsonb),
    'payees', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', private.payee_display_name(p), 'job_title', p.job_title,
          'tenant_user_id', p.tenant_user_id, 'courier_id', p.courier_id, 'notes', p.notes, 'is_active', p.is_active,
          'linked', p.tenant_user_id is not null or p.courier_id is not null)
        order by p.is_active desc, private.payee_display_name(p))
        from public.payroll_payees p where p.tenant_id = p_tenant), '[]'::jsonb),
    'candidates', case when v_manage then jsonb_build_object(
      'members', coalesce((
        select jsonb_agg(jsonb_build_object('id', tu.id, 'name', coalesce(nullif(btrim(tu.display_name), ''), nullif(btrim(pr.full_name), ''), 'Sem nome'),
                                            'base_role', ro.base_role, 'role_name', ro.name)
                          order by coalesce(nullif(btrim(tu.display_name), ''), nullif(btrim(pr.full_name), ''), 'Sem nome'))
          from public.tenant_users tu join public.roles ro on ro.tenant_id = tu.tenant_id and ro.id = tu.role_id
          left join public.profiles pr on pr.id = tu.user_id
         where tu.tenant_id = p_tenant and tu.status = 'active' and not tu.is_owner
           and not exists (select 1 from public.payroll_payees x where x.tenant_id = p_tenant and x.tenant_user_id = tu.id)), '[]'::jsonb),
      'couriers', coalesce((
        select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
          from public.couriers c
         where c.tenant_id = p_tenant and c.is_active
           and not exists (select 1 from public.payroll_payees x where x.tenant_id = p_tenant and x.courier_id = c.id)
           and not exists (select 1 from public.payroll_payees x where x.tenant_id = p_tenant and x.tenant_user_id is not null
                             and x.tenant_user_id = c.tenant_user_id)), '[]'::jsonb)) end,
    'summary', (select jsonb_build_object(
        'overdue_count', count(*) filter (where status = 'pending' and due_date < v_today),
        'overdue_amount', coalesce(sum(amount) filter (where status = 'pending' and due_date < v_today), 0),
        'today_count', count(*) filter (where status = 'pending' and due_date = v_today),
        'today_amount', coalesce(sum(amount) filter (where status = 'pending' and due_date = v_today), 0),
        'next30_count', count(*) filter (where status = 'pending' and due_date > v_today and due_date <= v_today + 30),
        'next30_amount', coalesce(sum(amount) filter (where status = 'pending' and due_date > v_today and due_date <= v_today + 30), 0),
        'paid_month_amount', coalesce(sum(amount) filter (where status = 'paid'
                               and (paid_at at time zone coalesce((select timezone from public.tenants where id = p_tenant), 'America/Sao_Paulo'))::date
                                   >= date_trunc('month', v_today)::date), 0))
      from public.payables where tenant_id = p_tenant));
end $$;

-- Lembretes (menu, Início): contas que vencem hoje e atrasadas. Só leitura (chamada por GET em todas as telas do
-- painel): as contas já existem, geradas 60 dias à frente ao salvar a regra, ao abrir a tela e pela rotina diária.
create or replace function public.payables_reminders(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_today date;
begin
  perform private.require_can(p_tenant, 'payables.view');
  v_today := private.tenant_today(p_tenant);
  return (select jsonb_build_object(
      'today', v_today,
      'today_count', count(*) filter (where due_date = v_today),
      'today_amount', coalesce(sum(amount) filter (where due_date = v_today), 0),
      'overdue_count', count(*) filter (where due_date < v_today),
      'overdue_amount', coalesce(sum(amount) filter (where due_date < v_today), 0),
      'payroll_today', count(*) filter (where due_date = v_today and kind = 'payroll'),
      'payroll_overdue', count(*) filter (where due_date < v_today and kind = 'payroll'))
    from public.payables where tenant_id = p_tenant and status = 'pending' and due_date <= v_today);
end $$;

-- Pessoa que recebe: liga a um membro ou entregador existente (sem duplicar) ou só nome (sem cadastro)
create or replace function public.payables_save_payee(p_tenant uuid, p_id uuid, p_tenant_user uuid, p_courier uuid,
  p_name text, p_job_title text, p_notes text, p_is_active boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.payroll_payees; v_name text := btrim(coalesce(p_name, '')); v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
        v_today date; v_r uuid;
begin
  perform private.require_can(p_tenant, 'payables.manage');
  if p_job_title is null or p_job_title not in ('courier', 'cook', 'attendant', 'manager', 'waiter') then
    raise exception 'Cargo inválido' using errcode = '22023';
  end if;
  if p_tenant_user is not null and p_courier is not null then
    raise exception 'Escolha um membro da equipe ou um entregador, não os dois' using errcode = '22023';
  end if;
  if char_length(coalesce(v_notes, '')) > 200 then raise exception 'Observação: até 200 caracteres' using errcode = '22023'; end if;
  if p_tenant_user is not null then
    select coalesce(nullif(btrim(tu.display_name), ''), nullif(btrim(pr.full_name), ''), v_name) into v_name
      from public.tenant_users tu left join public.profiles pr on pr.id = tu.user_id
     where tu.tenant_id = p_tenant and tu.id = p_tenant_user and tu.status = 'active' and not tu.is_owner;
    if not found then raise exception 'Membro da equipe não encontrado' using errcode = 'PT404'; end if;
  elsif p_courier is not null then
    select coalesce(nullif(btrim(c.name), ''), v_name) into v_name from public.couriers c where c.tenant_id = p_tenant and c.id = p_courier;
    if not found then raise exception 'Entregador não encontrado' using errcode = 'PT404'; end if;
    if exists (select 1 from public.couriers c join public.payroll_payees x on x.tenant_id = c.tenant_id and x.tenant_user_id = c.tenant_user_id
                where c.tenant_id = p_tenant and c.id = p_courier and (p_id is null or x.id <> p_id)) then
      raise exception 'Esta pessoa já tem cadastro de pagamento' using errcode = '22023';
    end if;
  end if;
  if char_length(v_name) not between 2 and 80 then raise exception 'Nome: 2 a 80 caracteres' using errcode = '22023'; end if;
  begin
    if p_id is null then
      insert into public.payroll_payees(tenant_id, tenant_user_id, courier_id, name, job_title, notes, is_active)
      values (p_tenant, p_tenant_user, p_courier, v_name, p_job_title, v_notes, coalesce(p_is_active, true))
      returning * into v;
    else
      update public.payroll_payees set tenant_user_id = p_tenant_user, courier_id = p_courier, name = v_name, job_title = p_job_title,
             notes = v_notes, is_active = coalesce(p_is_active, is_active)
       where id = p_id and tenant_id = p_tenant
      returning * into v;
      if v.id is null then raise exception 'Cadastro de pagamento não encontrado' using errcode = 'PT404'; end if;
    end if;
  exception when unique_violation then
    raise exception 'Esta pessoa já tem cadastro de pagamento' using errcode = '22023';
  end;
  -- Pessoa desativada: os pagamentos dela param (regras inativas, contas futuras pendentes saem)
  if not v.is_active then
    v_today := private.tenant_today(p_tenant);
    for v_r in update public.payable_rules set is_active = false where tenant_id = p_tenant and payee_id = v.id and is_active returning id loop
      perform private.payables_drop_future(v_r, v_today);
    end loop;
  end if;
  return jsonb_build_object('id', v.id, 'name', private.payee_display_name(v), 'job_title', v.job_title, 'is_active', v.is_active,
                            'tenant_user_id', v.tenant_user_id, 'courier_id', v.courier_id);
end $$;

-- Regra de despesa recorrente ou de pagamento. Ao alterar, as contas futuras pendentes (não ajustadas) são refeitas.
create or replace function public.payables_save_rule(p_tenant uuid, p_id uuid, p_kind text, p_category text, p_description text,
  p_supplier text, p_payee uuid, p_amount numeric, p_frequency text, p_day_of_month int, p_start_date date, p_end_date date,
  p_payment_method text, p_notes text, p_is_active boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.payable_rules; v_today date := private.tenant_today(p_tenant);
        v_desc text := btrim(coalesce(p_description, '')); v_sup text := nullif(btrim(coalesce(p_supplier, '')), '');
        v_notes text := nullif(btrim(coalesce(p_notes, '')), ''); v_day int := p_day_of_month;
begin
  perform private.require_can(p_tenant, 'payables.manage');
  if p_kind is null or p_kind not in ('expense', 'payroll') then raise exception 'Tipo inválido' using errcode = '22023'; end if;
  if p_category is null or p_category not in ('energia', 'agua', 'aluguel', 'internet', 'gas', 'telefone', 'fornecedor', 'impostos',
                                               'manutencao', 'salario', 'outros') then
    raise exception 'Categoria inválida' using errcode = '22023';
  end if;
  if char_length(v_desc) not between 2 and 80 then raise exception 'Descrição: 2 a 80 caracteres' using errcode = '22023'; end if;
  if char_length(coalesce(v_sup, '')) > 80 then raise exception 'Fornecedor: até 80 caracteres' using errcode = '22023'; end if;
  if char_length(coalesce(v_notes, '')) > 200 then raise exception 'Observação: até 200 caracteres' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000000 or p_amount <> round(p_amount, 2) then
    raise exception 'Valor: de R$ 0,01 a R$ 10.000.000,00' using errcode = '22023';
  end if;
  if p_frequency is null or p_frequency not in ('once', 'weekly', 'biweekly', 'monthly', 'yearly') then
    raise exception 'Frequência inválida' using errcode = '22023';
  end if;
  if p_start_date is null then raise exception 'Informe a data do primeiro vencimento' using errcode = '22023'; end if;
  if p_start_date < v_today - 366 or p_start_date > v_today + 3660 then raise exception 'Data do primeiro vencimento fora do intervalo' using errcode = '22023'; end if;
  if p_end_date is not null and p_end_date < p_start_date then raise exception 'O fim não pode ser antes do início' using errcode = '22023'; end if;
  if p_frequency = 'monthly' then
    v_day := coalesce(v_day, extract(day from p_start_date)::int);
    if v_day not between 1 and 31 then raise exception 'Dia do vencimento: de 1 a 31' using errcode = '22023'; end if;
  else
    v_day := null;
  end if;
  if p_payment_method is not null and p_payment_method not in ('pix', 'cash', 'card', 'boleto', 'transfer', 'other') then
    raise exception 'Forma de pagamento inválida' using errcode = '22023';
  end if;
  if p_kind = 'payroll' then
    if p_payee is null then raise exception 'Escolha quem recebe' using errcode = '22023'; end if;
    if not exists (select 1 from public.payroll_payees where tenant_id = p_tenant and id = p_payee and is_active) then
      raise exception 'Pessoa não encontrada' using errcode = 'PT404';
    end if;
  elsif p_payee is not null then
    raise exception 'Despesa não tem pessoa da equipe' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.payable_rules(tenant_id, kind, category, description, supplier, payee_id, amount, frequency, day_of_month,
                                     start_date, end_date, payment_method, notes, is_active, created_on)
    values (p_tenant, p_kind, p_category, v_desc, v_sup, p_payee, p_amount, p_frequency, v_day,
            p_start_date, p_end_date, p_payment_method, v_notes, coalesce(p_is_active, true), v_today)
    returning * into v;
  else
    update public.payable_rules set kind = p_kind, category = p_category, description = v_desc, supplier = v_sup, payee_id = p_payee,
           amount = p_amount, frequency = p_frequency, day_of_month = v_day, start_date = p_start_date, end_date = p_end_date,
           payment_method = p_payment_method, notes = v_notes, is_active = coalesce(p_is_active, is_active)
     where id = p_id and tenant_id = p_tenant
    returning * into v;
    if v.id is null then raise exception 'Regra não encontrada' using errcode = 'PT404'; end if;
    perform private.payables_drop_future(v.id, v_today);
  end if;
  perform private.payables_generate(p_tenant);
  return to_jsonb(v) - 'tenant_id' - 'created_by';
end $$;

-- Ajustar uma conta pendente (ex.: valor real da conta de luz do mês, ou nova data)
create or replace function public.payables_update_bill(p_id uuid, p_amount numeric, p_due_date date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.payables;
begin
  select * into v from public.payables where id = p_id;
  if v.id is null then raise exception 'Conta não encontrada' using errcode = 'PT404'; end if;
  perform private.require_can(v.tenant_id, 'payables.manage');
  select * into v from public.payables where id = p_id for update;
  if v.status <> 'pending' then raise exception 'Só contas pendentes podem ser ajustadas' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000000 or p_amount <> round(p_amount, 2) then
    raise exception 'Valor: de R$ 0,01 a R$ 10.000.000,00' using errcode = '22023';
  end if;
  if p_due_date is null or abs(p_due_date - v.competence) > 366 then raise exception 'Data de vencimento inválida' using errcode = '22023'; end if;
  update public.payables set amount = p_amount, due_date = p_due_date, is_adjusted = true where id = p_id returning * into v;
  return to_jsonb(v) - 'tenant_id';
end $$;

-- Dar baixa: cria uma despesa confirmada no Financeiro (uma só) e marca a conta como paga
create or replace function public.payables_pay(p_id uuid, p_amount numeric default null, p_payment_method text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.payables; v_amount numeric; v_method text; v_fin uuid; v_desc text; v_p public.payroll_payees; v_today date;
begin
  select * into v from public.payables where id = p_id;
  if v.id is null then raise exception 'Conta não encontrada' using errcode = 'PT404'; end if;
  perform private.require_can(v.tenant_id, 'payables.confirm');
  select * into v from public.payables where id = p_id for update;
  if v.status = 'paid' then raise exception 'Esta conta já foi paga' using errcode = '22023'; end if;
  if v.status <> 'pending' then raise exception 'Conta cancelada: reabra antes de pagar' using errcode = '22023'; end if;
  v_amount := coalesce(p_amount, v.amount);
  if v_amount <= 0 or v_amount > 10000000 or v_amount <> round(v_amount, 2) then
    raise exception 'Valor: de R$ 0,01 a R$ 10.000.000,00' using errcode = '22023';
  end if;
  v_method := coalesce(p_payment_method, v.payment_method);
  if v_method is not null and v_method not in ('pix', 'cash', 'card', 'boleto', 'transfer', 'other') then
    raise exception 'Forma de pagamento inválida' using errcode = '22023';
  end if;
  v_desc := v.description;
  if v.payee_id is not null then
    select * into v_p from public.payroll_payees where tenant_id = v.tenant_id and id = v.payee_id;
    v_desc := left(v.description || ' — ' || private.payee_display_name(v_p), 200);
  end if;
  v_today := private.tenant_today(v.tenant_id);
  insert into public.financial_transactions(tenant_id, type, category, description, amount, payment_method, status, due_date,
                                            confirmed_at, created_by)
  values (v.tenant_id, 'expense', v.category, v_desc, v_amount, v_method, 'confirmed', v_today, now(), auth.uid())
  returning id into v_fin;
  update public.payables set status = 'paid', amount = v_amount, payment_method = v_method, paid_at = now(), paid_by = auth.uid(),
         financial_transaction_id = v_fin, is_adjusted = is_adjusted or v_amount <> v.amount
   where id = p_id returning * into v;
  return to_jsonb(v) - 'tenant_id';
end $$;

-- Reabrir: conta paga volta a pendente e a despesa ligada é cancelada; conta cancelada volta a pendente
create or replace function public.payables_reopen(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.payables;
begin
  select * into v from public.payables where id = p_id;
  if v.id is null then raise exception 'Conta não encontrada' using errcode = 'PT404'; end if;
  perform private.require_can(v.tenant_id, 'payables.confirm');
  select * into v from public.payables where id = p_id for update;
  if v.status = 'pending' then raise exception 'A conta já está pendente' using errcode = '22023'; end if;
  if v.status = 'paid' and v.financial_transaction_id is not null then
    update public.financial_transactions set status = 'cancelled'
     where id = v.financial_transaction_id and tenant_id = v.tenant_id and status <> 'cancelled';
  end if;
  update public.payables set status = 'pending', paid_at = null, paid_by = null, financial_transaction_id = null
   where id = p_id returning * into v;
  return to_jsonb(v) - 'tenant_id';
end $$;

-- Cancelar uma conta pendente (ex.: não haverá cobrança neste mês). A regra continua.
create or replace function public.payables_cancel(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.payables;
begin
  select * into v from public.payables where id = p_id;
  if v.id is null then raise exception 'Conta não encontrada' using errcode = 'PT404'; end if;
  perform private.require_can(v.tenant_id, 'payables.manage');
  select * into v from public.payables where id = p_id for update;
  if v.status <> 'pending' then raise exception 'Só contas pendentes podem ser canceladas' using errcode = '22023'; end if;
  update public.payables set status = 'cancelled' where id = p_id returning * into v;
  return to_jsonb(v) - 'tenant_id';
end $$;

-- 8. Grants ------------------------------------------------------------------------------------------------
revoke all on function private.tenant_today(uuid), private.payables_dates(text, date, int, date, date), private.payables_generate(uuid),
  private.payables_generate_all(), private.payables_drop_future(uuid, date), private.payee_display_name(public.payroll_payees)
  from public, anon, authenticated;
grant execute on function private.tenant_today(uuid), private.payables_dates(text, date, int, date, date), private.payables_generate(uuid),
  private.payables_generate_all(), private.payables_drop_future(uuid, date), private.payee_display_name(public.payroll_payees)
  to service_role;
revoke all on function public.payables_overview(uuid, date, date), public.payables_reminders(uuid),
  public.payables_save_payee(uuid, uuid, uuid, uuid, text, text, text, boolean),
  public.payables_save_rule(uuid, uuid, text, text, text, text, uuid, numeric, text, int, date, date, text, text, boolean),
  public.payables_update_bill(uuid, numeric, date), public.payables_pay(uuid, numeric, text), public.payables_reopen(uuid),
  public.payables_cancel(uuid)
  from public, anon;
grant execute on function public.payables_overview(uuid, date, date), public.payables_reminders(uuid),
  public.payables_save_payee(uuid, uuid, uuid, uuid, text, text, text, boolean),
  public.payables_save_rule(uuid, uuid, text, text, text, text, uuid, numeric, text, int, date, date, text, text, boolean),
  public.payables_update_bill(uuid, numeric, date), public.payables_pay(uuid, numeric, text), public.payables_reopen(uuid),
  public.payables_cancel(uuid)
  to authenticated, service_role;

-- 9. Rotina diária (pg_cron, quando disponível): 03:17 UTC = 00:17 em Brasília --------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.schedule('ordena_payables_generate', '17 3 * * *', 'select private.payables_generate_all()');
    exception when others then
      raise notice 'pg_cron indisponível: %', sqlerrm;
    end;
  end if;
end $$;
