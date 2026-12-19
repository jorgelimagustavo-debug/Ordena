-- =============================================================================
-- ORDENA — Migration 0041: Contas a pagar — aviso antecipado
-- Aditiva:
--   * tabela nova payables_settings (uma linha por loja): com quantos dias de antecedência avisar (0 a 15; sem linha = 3).
--     RLS desde a criação, só leitura com payables.view; escrita só pela função payables_save_settings (payables.manage);
--   * payables_reminders (continua stable, só leitura, chamada por GET) passa a devolver também as contas que vencem
--     nos próximos N dias (soon_*), e o N configurado;
--   * payables_overview passa a devolver a configuração e o resumo "vencem em breve".
-- As chaves que já existiam nas respostas continuam iguais. Nenhum plano, preço, permissão, papel ou dado muda.
-- Erros: 22023 validação; 42501 sem permissão.
-- =============================================================================

-- 1. Configuração por loja -------------------------------------------------------------------------------
create table if not exists public.payables_settings (
  tenant_id    uuid primary key references public.tenants(id) on delete cascade,
  remind_days  int not null default 3 check (remind_days between 0 and 15),
  updated_by   uuid references auth.users(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table public.payables_settings is 'Contas a pagar: configuração da loja. remind_days = quantos dias antes do vencimento o painel começa a avisar (0 = só no dia). Sem linha = 3.';
create index if not exists payables_settings_updated_by_ix on public.payables_settings(updated_by);
create trigger payables_settings_touch before update on public.payables_settings
  for each row execute function private.touch_updated_at();
create trigger audit_payables_settings after insert or update or delete on public.payables_settings
  for each row execute function private.audit_row();

alter table public.payables_settings enable row level security;
create policy payables_settings_select on public.payables_settings for select to authenticated
  using (private.can_perm(tenant_id, 'payables.view'));
revoke all on public.payables_settings from public, anon, authenticated;
grant select on public.payables_settings to authenticated;
grant all on public.payables_settings to service_role;

-- Dias de antecedência da loja (padrão 3)
create or replace function private.payables_remind_days(p_tenant uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select remind_days from public.payables_settings where tenant_id = p_tenant), 3);
$$;

-- 2. Salvar a configuração ---------------------------------------------------------------------------------
create or replace function public.payables_save_settings(p_tenant uuid, p_remind_days int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.payables_settings;
begin
  perform private.require_can(p_tenant, 'payables.manage');
  if p_remind_days is null or p_remind_days not between 0 and 15 then
    raise exception 'Aviso antecipado: de 0 a 15 dias' using errcode = '22023';
  end if;
  insert into public.payables_settings(tenant_id, remind_days) values (p_tenant, p_remind_days)
  on conflict (tenant_id) do update set remind_days = excluded.remind_days, updated_by = auth.uid()
  returning * into v;
  return jsonb_build_object('remind_days', v.remind_days);
end $$;

-- 3. Lembretes: hoje, atrasadas e as que vencem nos próximos N dias (só leitura) -----------------------------
create or replace function public.payables_reminders(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_today date; v_days int;
begin
  perform private.require_can(p_tenant, 'payables.view');
  v_today := private.tenant_today(p_tenant);
  v_days := private.payables_remind_days(p_tenant);
  return (select jsonb_build_object(
      'today', v_today,
      'remind_days', v_days,
      'today_count', count(*) filter (where due_date = v_today),
      'today_amount', coalesce(sum(amount) filter (where due_date = v_today), 0),
      'overdue_count', count(*) filter (where due_date < v_today),
      'overdue_amount', coalesce(sum(amount) filter (where due_date < v_today), 0),
      'payroll_today', count(*) filter (where due_date = v_today and kind = 'payroll'),
      'payroll_overdue', count(*) filter (where due_date < v_today and kind = 'payroll'),
      'soon_count', count(*) filter (where due_date > v_today),
      'soon_amount', coalesce(sum(amount) filter (where due_date > v_today), 0),
      'payroll_soon', count(*) filter (where due_date > v_today and kind = 'payroll'),
      'soon_next', min(due_date) filter (where due_date > v_today))
    from public.payables where tenant_id = p_tenant and status = 'pending' and due_date <= v_today + v_days);
end $$;

-- 4. Visão geral: igual à 0040, mais a configuração e o resumo "vencem em breve" -------------------------------
create or replace function public.payables_overview(p_tenant uuid, p_from date default null, p_to date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_today date; v_from date; v_to date; v_manage boolean; v_days int;
begin
  perform private.require_can(p_tenant, 'payables.view');
  perform private.payables_generate(p_tenant);
  v_today := private.tenant_today(p_tenant);
  v_days := private.payables_remind_days(p_tenant);
  v_from := coalesce(p_from, date_trunc('month', v_today)::date);
  v_to := coalesce(p_to, v_today + 60);
  if v_to < v_from or v_to - v_from > 400 then raise exception 'Período inválido' using errcode = '22023'; end if;
  v_manage := private.can_perm(p_tenant, 'payables.manage');
  return jsonb_build_object(
    'today', v_today, 'from', v_from, 'to', v_to,
    'settings', jsonb_build_object('remind_days', v_days),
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
        'soon_count', count(*) filter (where status = 'pending' and due_date > v_today and due_date <= v_today + v_days),
        'soon_amount', coalesce(sum(amount) filter (where status = 'pending' and due_date > v_today and due_date <= v_today + v_days), 0),
        'next30_count', count(*) filter (where status = 'pending' and due_date > v_today and due_date <= v_today + 30),
        'next30_amount', coalesce(sum(amount) filter (where status = 'pending' and due_date > v_today and due_date <= v_today + 30), 0),
        'paid_month_amount', coalesce(sum(amount) filter (where status = 'paid'
                               and (paid_at at time zone coalesce((select timezone from public.tenants where id = p_tenant), 'America/Sao_Paulo'))::date
                                   >= date_trunc('month', v_today)::date), 0))
      from public.payables where tenant_id = p_tenant));
end $$;

-- 5. Grants ------------------------------------------------------------------------------------------------
revoke all on function private.payables_remind_days(uuid) from public, anon, authenticated;
grant execute on function private.payables_remind_days(uuid) to service_role;
revoke all on function public.payables_save_settings(uuid, int) from public, anon;
grant execute on function public.payables_save_settings(uuid, int) to authenticated, service_role;
