-- =============================================================================
-- ORDENA — Migration 0010: Dashboard, relatórios, CRM, análises e financeiro
-- Receita de VENDAS (pedidos não cancelados) ≠ RECEBIMENTOS (pagamentos confirmados).
-- =============================================================================

create or replace function public.dashboard_summary(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tz text; v_today date;
begin
  perform private.require_permission(p_tenant, 'dashboard.view');
  select timezone into v_tz from public.tenants where id = p_tenant;
  v_today := (now() at time zone v_tz)::date;
  return jsonb_build_object(
    'today_orders', (select count(*) from public.orders where tenant_id = p_tenant
                       and (created_at at time zone v_tz)::date = v_today and status <> 'cancelled'),
    'today_sales', (select coalesce(sum(total),0) from public.orders where tenant_id = p_tenant
                       and (created_at at time zone v_tz)::date = v_today and status <> 'cancelled'),
    'today_received', (select coalesce(sum(amount),0) from public.financial_transactions where tenant_id = p_tenant
                       and type = 'income' and status = 'confirmed' and (confirmed_at at time zone v_tz)::date = v_today),
    'pending_orders', (select count(*) from public.orders where tenant_id = p_tenant and status = 'pending'),
    'in_progress', (select count(*) from public.orders where tenant_id = p_tenant
                      and status in ('confirmed','preparing','ready','out_for_delivery')),
    'is_open', private.is_open(p_tenant),
    'last_7_days', (select jsonb_agg(jsonb_build_object('day', d::date, 'orders', coalesce(x.n,0), 'sales', coalesce(x.s,0)) order by d)
                      from generate_series(v_today - 6, v_today, interval '1 day') d
                      left join (select (created_at at time zone v_tz)::date dd, count(*) n, sum(total) s
                                   from public.orders where tenant_id = p_tenant and status <> 'cancelled'
                                    and created_at > now() - interval '8 days' group by 1) x on x.dd = d::date)
  );
end $$;

create or replace function public.report_sales(p_tenant uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tz text; v_adv boolean;
begin
  perform private.require_permission(p_tenant, 'reports.view');
  select timezone into v_tz from public.tenants where id = p_tenant;
  v_adv := private.has_feature(p_tenant, 'advanced_reports') and private.has_permission(p_tenant, 'reports_advanced.view');
  return (
    with o as (select * from public.orders where tenant_id = p_tenant
                 and (created_at at time zone v_tz)::date between p_from and p_to)
    select jsonb_build_object(
      'orders', (select count(*) from o where status <> 'cancelled'),
      'cancelled', (select count(*) from o where status = 'cancelled'),
      'sales', (select coalesce(sum(total),0) from o where status <> 'cancelled'),
      'avg_ticket', (select coalesce(round(avg(total),2),0) from o where status <> 'cancelled'),
      'received', (select coalesce(sum(amount),0) from public.financial_transactions
                     where tenant_id = p_tenant and type = 'income' and status = 'confirmed' and order_id is not null
                       and (confirmed_at at time zone v_tz)::date between p_from and p_to),
      'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'orders', n, 'sales', s) order by d), '[]'::jsonb)
                   from (select (created_at at time zone v_tz)::date d, count(*) n, sum(total) s from o
                          where status <> 'cancelled' group by 1) x),
      'advanced_available', v_adv,
      'by_product', case when v_adv then (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', q, 'sales', s) order by s desc), '[]'::jsonb)
                   from (select oi.name, sum(oi.quantity) q, sum(oi.total) s from public.order_items oi join o on o.id = oi.order_id
                          where o.status <> 'cancelled' group by oi.name order by 3 desc limit 30) x) end,
      'by_category', case when v_adv then (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'sales', s) order by s desc), '[]'::jsonb)
                   from (select coalesce(c.name, 'Sem categoria') name, sum(oi.total) s
                           from public.order_items oi join o on o.id = oi.order_id
                           left join public.products p on p.id = oi.product_id
                           left join public.categories c on c.id = p.category_id
                          where o.status <> 'cancelled' group by 1) x) end,
      'by_payment', case when v_adv then (select coalesce(jsonb_agg(jsonb_build_object('method', payment_method, 'orders', n, 'sales', s)), '[]'::jsonb)
                   from (select payment_method, count(*) n, sum(total) s from o where status <> 'cancelled' group by 1) x) end,
      'by_fulfillment', case when v_adv then (select coalesce(jsonb_agg(jsonb_build_object('type', fulfillment, 'orders', n, 'sales', s)), '[]'::jsonb)
                   from (select fulfillment, count(*) n, sum(total) s from o where status <> 'cancelled' group by 1) x) end,
      'by_hour', case when v_adv then (select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'orders', n) order by h), '[]'::jsonb)
                   from (select extract(hour from created_at at time zone v_tz)::int h, count(*) n from o
                          where status <> 'cancelled' group by 1) x) end
    ));
end $$;

create or replace function public.analytics_overview(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tz text;
begin
  perform private.require_can(p_tenant, 'analytics.view');
  select timezone into v_tz from public.tenants where id = p_tenant;
  return jsonb_build_object(
    'customers_total', (select count(*) from public.customers where tenant_id = p_tenant),
    'repeat_rate', (select case when count(*) = 0 then 0 else round(100.0 * count(*) filter (where orders_count >= 2) / count(*), 1) end
                      from public.customers where tenant_id = p_tenant and orders_count > 0),
    'avg_orders_per_customer', (select coalesce(round(avg(orders_count), 2), 0) from public.customers
                                 where tenant_id = p_tenant and orders_count > 0),
    'ltv', (select coalesce(round(avg(total_spent), 2), 0) from public.customers where tenant_id = p_tenant and orders_count > 0),
    'heatmap', (select coalesce(jsonb_agg(jsonb_build_object('dow', dow, 'hour', h, 'orders', n)), '[]'::jsonb)
                  from (select extract(dow from created_at at time zone v_tz)::int dow,
                               extract(hour from created_at at time zone v_tz)::int h, count(*) n
                          from public.orders where tenant_id = p_tenant and status <> 'cancelled'
                           and created_at > now() - interval '90 days' group by 1, 2) x),
    'cohorts', (select coalesce(jsonb_agg(jsonb_build_object('cohort', cohort, 'customers', n, 'returned', r) order by cohort), '[]'::jsonb)
                  from (select to_char(date_trunc('month', first_order_at), 'YYYY-MM') cohort, count(*) n,
                               count(*) filter (where orders_count >= 2) r
                          from public.customers where tenant_id = p_tenant and first_order_at > now() - interval '12 months'
                         group by 1) x)
  );
end $$;

-- Segmentação de CRM
create or replace function public.crm_segments(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_vip numeric;
begin
  perform private.require_can(p_tenant, 'crm.view');
  select percentile_cont(0.9) within group (order by total_spent) into v_vip
    from public.customers where tenant_id = p_tenant and orders_count > 0;
  return (select jsonb_build_object(
    'counts', jsonb_build_object(
      'new', count(*) filter (where orders_count = 1 and last_order_at > now() - interval '30 days'),
      'recurrent', count(*) filter (where orders_count >= 3 and last_order_at > now() - interval '30 days'),
      'vip', count(*) filter (where orders_count > 0 and total_spent >= coalesce(v_vip, 0) and v_vip is not null),
      'at_risk', count(*) filter (where orders_count >= 2 and last_order_at between now() - interval '60 days' and now() - interval '30 days'),
      'inactive', count(*) filter (where orders_count > 0 and last_order_at < now() - interval '60 days'),
      'never_ordered', count(*) filter (where orders_count = 0)),
    'vip_threshold', v_vip,
    'customers', coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'orders_count', orders_count,
        'total_spent', total_spent, 'avg_ticket', case when orders_count > 0 then round(total_spent / orders_count, 2) else 0 end,
        'last_order_at', last_order_at, 'tags', tags, 'marketing_consent', marketing_consent,
        'segment', case
           when orders_count = 0 then 'never_ordered'
           when last_order_at < now() - interval '60 days' then 'inactive'
           when v_vip is not null and total_spent >= v_vip then 'vip'
           when orders_count >= 2 and last_order_at < now() - interval '30 days' then 'at_risk'
           when orders_count >= 3 then 'recurrent'
           else 'new' end) order by total_spent desc), '[]'::jsonb))
    from public.customers where tenant_id = p_tenant);
end $$;

create or replace function public.customer_detail(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_c public.customers;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then raise exception 'Cliente não encontrado' using errcode = 'P0002'; end if;
  perform private.require_can(v_c.tenant_id, 'customers.view');
  return to_jsonb(v_c) || jsonb_build_object(
    'avg_ticket', case when v_c.orders_count > 0 then round(v_c.total_spent / v_c.orders_count, 2) else 0 end,
    'days_between_orders', (select round(extract(epoch from (max(created_at) - min(created_at))) / 86400 / nullif(count(*) - 1, 0), 1)
                              from public.orders where customer_id = v_c.id and status <> 'cancelled'),
    'addresses', (select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb) from public.customer_addresses a where a.customer_id = v_c.id),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'number', number, 'total', total, 'status', status,
                   'created_at', created_at) order by created_at desc), '[]'::jsonb)
                 from (select * from public.orders where customer_id = v_c.id order by created_at desc limit 50) o),
    'favorite_products', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', q) order by q desc), '[]'::jsonb)
                 from (select oi.name, sum(oi.quantity) q from public.order_items oi join public.orders o on o.id = oi.order_id
                        where o.customer_id = v_c.id and o.status <> 'cancelled' group by 1 order by 2 desc limit 5) x),
    'interactions', case when private.can_perm(v_c.tenant_id, 'crm.view') then
                 (select coalesce(jsonb_agg(to_jsonb(i) order by i.created_at desc), '[]'::jsonb)
                    from public.customer_interactions i where i.customer_id = v_c.id) end
  );
end $$;

create or replace function public.financial_summary(p_tenant uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_full boolean; v_tz text;
begin
  perform private.require_can(p_tenant, 'financial.view');
  select timezone into v_tz from public.tenants where id = p_tenant;
  select coalesce(e.config->>'level', 'full') = 'full' into v_full
    from private.effective_entitlements(p_tenant) e where e.feature_key = 'financial_management';
  return (
    with f as (select * from public.financial_transactions where tenant_id = p_tenant and due_date between p_from and p_to)
    select jsonb_build_object(
      'level', case when v_full then 'full' else 'basic' end,
      'income_confirmed', (select coalesce(sum(amount),0) from f where type = 'income' and status = 'confirmed'),
      'income_pending', (select coalesce(sum(amount),0) from f where type = 'income' and status = 'pending'),
      'expense_confirmed', (select coalesce(sum(amount),0) from f where type = 'expense' and status = 'confirmed'),
      'expense_pending', (select coalesce(sum(amount),0) from f where type = 'expense' and status = 'pending'),
      'result', (select coalesce(sum(case when type = 'income' then amount else -amount end),0) from f where status = 'confirmed'),
      'gross_sales', (select coalesce(sum(total),0) from public.orders where tenant_id = p_tenant and status <> 'cancelled'
                        and (created_at at time zone v_tz)::date between p_from and p_to),
      'unpaid_orders', (select coalesce(sum(total),0) from public.orders where tenant_id = p_tenant and status <> 'cancelled'
                        and payment_status = 'unpaid' and (created_at at time zone v_tz)::date between p_from and p_to),
      'by_payment_method', (select coalesce(jsonb_agg(jsonb_build_object('method', m, 'amount', a)), '[]'::jsonb)
                   from (select coalesce(payment_method,'outros') m, sum(amount) a from f
                          where type = 'income' and status = 'confirmed' group by 1) x),
      'by_category', case when v_full then (select coalesce(jsonb_agg(jsonb_build_object('type', type, 'category', category, 'amount', a)), '[]'::jsonb)
                   from (select type, category, sum(amount) a from f where status = 'confirmed' group by 1, 2) x) end,
      'by_month', case when v_full then (select coalesce(jsonb_agg(jsonb_build_object('month', m, 'income', i, 'expense', e) order by m), '[]'::jsonb)
                   from (select to_char(due_date, 'YYYY-MM') m,
                                sum(amount) filter (where type = 'income') i, sum(amount) filter (where type = 'expense') e
                           from f where status = 'confirmed' group by 1) x) end
    ));
end $$;

create or replace function public.confirm_financial_transaction(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_f public.financial_transactions;
begin
  select * into v_f from public.financial_transactions where id = p_id for update;
  if v_f.id is null then raise exception 'Lançamento não encontrado' using errcode = 'P0002'; end if;
  perform private.require_can(v_f.tenant_id, 'financial.confirm');
  if v_f.status <> 'pending' then raise exception 'Lançamento não está pendente' using errcode = '22023'; end if;
  update public.financial_transactions set status = 'confirmed', confirmed_at = now() where id = p_id;
end $$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
grant execute on function private.has_feature(uuid, text) to anon;
