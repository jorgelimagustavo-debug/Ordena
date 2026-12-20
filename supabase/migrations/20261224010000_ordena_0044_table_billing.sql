-- =============================================================================
-- ORDENA — Migration 0044: Conta e Pagamento das comandas (ORDENA Comandas, fase 2)
-- Aditiva, sobre as comandas (0034, 0035, 0042):
--   * table_payments: vários pagamentos na mesma comanda (dinheiro, Pix, cartões, vale...), com
--     troco no dinheiro, divisão (igual, por itens ou valor livre) e estorno com motivo. Pix é
--     só registro manual: nada é cobrado nem conferido automaticamente;
--   * table_payment_items: itens pagos numa divisão por itens (o mesmo item não é pago duas vezes);
--   * table_billing_settings: taxa de serviço por loja, DESLIGADA por padrão (sem linha = desligada);
--   * table_sessions ganha desconto (valor, motivo, quem aplicou), taxa de serviço da comanda e os
--     valores do fechamento (taxa, pago, motivo do fechamento com saldo);
--   * financial_transactions ganha table_payment_id: CADA pagamento registrado vira UMA receita
--     confirmada ligada a ele; o estorno cancela essa receita;
--   * as rodadas pagas pelo fechamento da comanda NÃO geram uma segunda receita: o gatilho
--     order_payment_to_finance passa a pular só esse caminho (marcado na transação). Delivery,
--     balcão e o "marcar como pago" de um pedido seguem exatamente como antes;
--   * a conta só fecha quitada; fechar com saldo exige motivo e fica na linha do tempo;
--   * close_table mantém as chaves: paga o saldo restante com a forma escolhida e fecha.
-- Permissões existentes: ver conta e pré-conta = tables.view; pagamentos, estorno, desconto, taxa,
-- fechamento e configuração = tables.manage. O papel Garçom (tables.view + tables.create) não fecha
-- conta, não registra pagamento, não vê a lista de pagamentos nem o Financeiro.
-- Nenhuma permissão nova, nenhum recurso de plano novo, nenhuma extensão nova.
-- =============================================================================

-- 1. Configuração da taxa de serviço (opcional, desligada por padrão) ---------------------------
create table public.table_billing_settings (
  tenant_id            uuid primary key references public.tenants(id) on delete cascade,
  service_fee_enabled  boolean not null default false,
  service_fee_pct      numeric(5,2) not null default 10 check (service_fee_pct > 0 and service_fee_pct <= 30),
  updated_at           timestamptz not null default now()
);
comment on table public.table_billing_settings is 'Comandas: taxa de serviço da loja. Sem linha = taxa desligada.';

-- 2. Comanda: desconto, taxa e valores do fechamento ---------------------------------------------
alter table public.table_sessions
  add column if not exists discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0),
  add column if not exists discount_reason text check (discount_reason is null or length(trim(discount_reason)) between 3 and 200),
  add column if not exists discount_by uuid references auth.users(id),
  add column if not exists discount_at timestamptz,
  add column if not exists service_fee_pct numeric(5,2) check (service_fee_pct is null or (service_fee_pct >= 0 and service_fee_pct <= 30)),
  add column if not exists service_fee_amount numeric(12,2) check (service_fee_amount is null or service_fee_amount >= 0),
  add column if not exists paid_amount numeric(12,2) check (paid_amount is null or paid_amount >= 0),
  add column if not exists close_reason text check (close_reason is null or length(trim(close_reason)) between 3 and 200);
comment on column public.table_sessions.service_fee_pct is 'Taxa de serviço desta comanda (%). Nulo = segue a configuração da loja; 0 = sem taxa.';

-- 3. Pagamentos da comanda ---------------------------------------------------------------------
create table public.table_payments (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  session_id      uuid not null,
  amount          numeric(12,2) not null check (amount > 0),
  method          text not null check (length(method) between 1 and 40),
  tendered        numeric(12,2) check (tendered is null or tendered >= amount),
  change_amount   numeric(12,2) not null default 0 check (change_amount >= 0),
  split_kind      text not null default 'amount' check (split_kind in ('full', 'equal', 'items', 'amount')),
  split_parts     int check (split_parts is null or split_parts between 2 and 50),
  status          text not null default 'paid' check (status in ('paid', 'refunded')),
  received_by     uuid references auth.users(id),
  created_at      timestamptz not null default now(),
  refunded_by     uuid references auth.users(id),
  refunded_at     timestamptz,
  refund_reason   text check (refund_reason is null or length(trim(refund_reason)) between 3 and 200),
  unique (tenant_id, id),
  check ((status = 'refunded') = (refunded_at is not null)),
  foreign key (tenant_id, session_id) references public.table_sessions(tenant_id, id) on delete cascade
);
create index table_payments_session_idx on public.table_payments(tenant_id, session_id, created_at);
comment on table public.table_payments is 'Pagamentos de uma comanda (ORDENA Comandas fase 2). Cada um vira uma receita no Financeiro.';

create table public.table_payment_items (
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  payment_id     uuid not null,
  order_item_id  uuid not null references public.order_items(id) on delete cascade,
  quantity       int not null check (quantity between 1 and 99),
  primary key (payment_id, order_item_id),
  foreign key (tenant_id, payment_id) references public.table_payments(tenant_id, id) on delete cascade
);
create index table_payment_items_item_idx on public.table_payment_items(order_item_id);

create trigger table_payments_tenant_immutable before update on public.table_payments
  for each row execute function private.prevent_tenant_change();

-- 4. Receita ligada ao pagamento ------------------------------------------------------------------
alter table public.financial_transactions add column if not exists table_payment_id uuid;
alter table public.financial_transactions add constraint financial_table_payment_fk
  foreign key (tenant_id, table_payment_id) references public.table_payments(tenant_id, id) on delete set null (table_payment_id);
create unique index financial_table_payment_uq on public.financial_transactions(tenant_id, table_payment_id)
  where table_payment_id is not null;
comment on column public.financial_transactions.table_payment_id is 'Pagamento de comanda que gerou esta receita (fase 2). Nulo = outras origens.';

-- Mesma regra de antes; só o fechamento da comanda (marcado na transação) não gera receita por
-- rodada, porque os pagamentos da comanda já geraram as receitas.
create or replace function private.order_payment_to_finance()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    if new.table_session_id is not null and current_setting('ordena.table_settle', true) = new.table_session_id::text then
      return new;
    end if;
    insert into public.financial_transactions
      (tenant_id, type, category, description, amount, payment_method, status, order_id,
       due_date, confirmed_at, created_by)
    values (new.tenant_id, 'income', 'vendas', 'Pedido #' || new.number, new.total,
            new.payment_method, 'confirmed', new.id, current_date, now(), auth.uid())
    on conflict do nothing;
  elsif new.payment_status = 'refunded' and old.payment_status = 'paid' then
    update public.financial_transactions set status = 'cancelled'
     where tenant_id = new.tenant_id and order_id = new.id and type = 'income' and status <> 'cancelled';
  end if;
  return new;
end $$;

-- 5. Linha do tempo: novos tipos de evento (os antigos continuam) ---------------------------------
alter table public.table_session_events drop constraint table_session_events_kind_check;
alter table public.table_session_events add constraint table_session_events_kind_check
  check (kind in ('opened', 'round_added', 'transferred', 'bill_requested', 'bill_request_cancelled',
                  'responsible_changed', 'info_updated', 'closed', 'cancelled',
                  'payment_added', 'payment_refunded', 'discount_set', 'service_fee_set', 'force_closed'));

-- 6. RLS ----------------------------------------------------------------------------------------
alter table public.table_billing_settings enable row level security;
alter table public.table_payments enable row level security;
alter table public.table_payment_items enable row level security;

create policy table_billing_settings_select on public.table_billing_settings for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view'));
-- lista de pagamentos: só quem fecha conta (o garçom vê o total pago e o saldo pela função)
create policy table_payments_select on public.table_payments for select to authenticated
  using (private.has_permission(tenant_id, 'tables.manage'));
create policy table_payment_items_select on public.table_payment_items for select to authenticated
  using (private.has_permission(tenant_id, 'tables.manage'));

revoke all on public.table_billing_settings, public.table_payments, public.table_payment_items from public, anon, authenticated;
grant select on public.table_billing_settings, public.table_payments, public.table_payment_items to authenticated;
grant all on public.table_billing_settings, public.table_payments, public.table_payment_items to service_role;

-- 7. Cálculo da conta (servidor) -------------------------------------------------------------------
-- subtotal = rodadas não canceladas; taxa = % sobre (subtotal - desconto); total = subtotal - desconto + taxa;
-- pago = pagamentos ativos + rodadas já pagas fora da comanda (ex.: "marcar como pago" no pedido);
-- saldo = total - pago.
create or replace function private.table_bill_numbers(p_session public.table_sessions,
  out subtotal numeric, out discount numeric, out service_pct numeric, out service_fee numeric,
  out total numeric, out paid numeric, out paid_rounds numeric, out balance numeric, out rounds int)
language plpgsql stable security definer set search_path = '' as $$
declare v_on boolean; v_pct numeric;
begin
  select coalesce(sum(o.total), 0), count(*),
         coalesce(sum(o.total) filter (where o.payment_status = 'paid'), 0)
    into subtotal, rounds, paid_rounds
    from public.orders o where o.tenant_id = p_session.tenant_id and o.table_session_id = p_session.id and o.status <> 'cancelled';
  discount := least(coalesce(p_session.discount_amount, 0), subtotal);
  if p_session.service_fee_pct is not null then
    service_pct := p_session.service_fee_pct;
  else
    select s.service_fee_enabled, s.service_fee_pct into v_on, v_pct from public.table_billing_settings s where s.tenant_id = p_session.tenant_id;
    service_pct := case when coalesce(v_on, false) then v_pct else 0 end;
  end if;
  service_fee := round((subtotal - discount) * service_pct / 100, 2);
  total := subtotal - discount + service_fee;
  select coalesce(sum(p.amount), 0) into paid from public.table_payments p
   where p.tenant_id = p_session.tenant_id and p.session_id = p_session.id and p.status = 'paid';
  paid := paid + paid_rounds;
  balance := total - paid;
end $$;
revoke all on function private.table_bill_numbers(public.table_sessions) from public, anon, authenticated;

create or replace function private.table_session_label(p_session public.table_sessions)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select dt.label from public.dining_tables dt where dt.id = p_session.table_id), 'Comanda');
$$;
revoke all on function private.table_session_label(public.table_sessions) from public, anon, authenticated;

-- Registra um pagamento e a receita correspondente (uso interno).
create or replace function private.add_table_payment(p_session public.table_sessions, p_amount numeric, p_method text,
  p_tendered numeric, p_split_kind text, p_split_parts int)
returns public.table_payments language plpgsql security definer set search_path = '' as $$
declare v_p public.table_payments; v_change numeric := 0;
begin
  if p_method is null or p_method = 'tab' or not exists (
       select 1 from public.tenant_settings ts where ts.tenant_id = p_session.tenant_id and p_method = any(ts.payment_methods)) then
    raise exception 'Forma de pagamento não aceita' using errcode = '22023';
  end if;
  if p_tendered is not null then
    if p_method <> 'cash' then raise exception 'Valor recebido e troco são só para dinheiro' using errcode = '22023'; end if;
    if p_tendered < p_amount then raise exception 'O valor recebido é menor que o pagamento' using errcode = '22023'; end if;
    v_change := p_tendered - p_amount;
  end if;
  insert into public.table_payments(tenant_id, session_id, amount, method, tendered, change_amount, split_kind, split_parts, received_by)
  values (p_session.tenant_id, p_session.id, p_amount, p_method, p_tendered, v_change, p_split_kind, p_split_parts, auth.uid())
  returning * into v_p;
  insert into public.financial_transactions(tenant_id, type, category, description, amount, payment_method, status,
                                            due_date, confirmed_at, created_by, table_payment_id)
  values (p_session.tenant_id, 'income', 'vendas', left(private.table_session_label(p_session) || ' · pagamento da conta', 200),
          p_amount, p_method, 'confirmed', current_date, now(), auth.uid(), v_p.id);
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (p_session.tenant_id, p_session.id, 'payment_added', auth.uid(), jsonb_strip_nulls(jsonb_build_object(
    'amount', p_amount, 'method', p_method, 'split', p_split_kind, 'parts', p_split_parts,
    'change', nullif(v_change, 0))));
  return v_p;
end $$;
revoke all on function private.add_table_payment(public.table_sessions, numeric, text, numeric, text, int) from public, anon, authenticated;

-- Fecha a comanda (uso interno, depois das checagens): rodadas prontas viram entregues, as não
-- pagas ficam pagas SEM receita por rodada e a comanda guarda os valores do fechamento.
create or replace function private.settle_session(p_session public.table_sessions, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b record; v_methods text[]; v_method text;
begin
  select * into b from private.table_bill_numbers(p_session);
  select array_agg(distinct p.method) into v_methods from public.table_payments p
   where p.tenant_id = p_session.tenant_id and p.session_id = p_session.id and p.status = 'paid';
  v_method := case when coalesce(array_length(v_methods, 1), 0) = 1 then v_methods[1]
                   when coalesce(array_length(v_methods, 1), 0) > 1 then 'multiple' end;
  if p_reason is not null then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (p_session.tenant_id, p_session.id, 'force_closed', auth.uid(),
            jsonb_build_object('reason', p_reason, 'balance', b.balance, 'total', b.total));
  end if;
  perform set_config('ordena.table_settle', p_session.id::text, true);
  perform set_config('ordena.status_note', 'Conta da mesa fechada', true);
  update public.orders set status = 'delivered'
   where tenant_id = p_session.tenant_id and table_session_id = p_session.id and status = 'ready';
  update public.orders set payment_method = case when v_method is null or v_method = 'multiple' then payment_method else v_method end,
         payment_status = 'paid'
   where tenant_id = p_session.tenant_id and table_session_id = p_session.id and status <> 'cancelled' and payment_status = 'unpaid';
  perform set_config('ordena.table_settle', '', true);
  update public.table_sessions
     set status = 'closed', closed_by = auth.uid(), closed_at = now(), payment_method = v_method, total = b.total,
         service_fee_amount = b.service_fee, paid_amount = b.paid, close_reason = p_reason,
         service_fee_pct = b.service_pct, discount_amount = b.discount
   where id = p_session.id;
  return jsonb_build_object('status', 'closed', 'total', b.total, 'rounds', b.rounds, 'paid', b.paid,
                            'balance', b.balance, 'payment_method', v_method);
end $$;
revoke all on function private.settle_session(public.table_sessions, text) from public, anon, authenticated;

-- 8. Funções públicas -----------------------------------------------------------------------------

-- Conta da comanda: valores, itens (com quanto já foi pago na divisão por itens), formas aceitas e,
-- para quem fecha conta, a lista de pagamentos. Sem telefone do cliente.
create or replace function public.table_bill(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.table_sessions; b record; v_manage boolean; v_set public.table_billing_settings;
begin
  select * into v from public.table_sessions where id = p_session;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then raise exception 'Comanda não encontrada' using errcode = 'P0002'; end if;
  perform private.require_can(v.tenant_id, 'tables.view');
  v_manage := private.can_perm(v.tenant_id, 'tables.manage');
  select * into b from private.table_bill_numbers(v);
  select * into v_set from public.table_billing_settings where tenant_id = v.tenant_id;
  return jsonb_build_object(
    'session_id', v.id, 'status', v.status, 'label', private.table_session_label(v),
    'kind', (select dt.kind from public.dining_tables dt where dt.id = v.table_id),
    'customer_name', v.customer_name, 'guests', v.guests, 'opened_at', v.opened_at, 'closed_at', v.closed_at,
    'timezone', (select t.timezone from public.tenants t where t.id = v.tenant_id),
    'store_name', (select t.name from public.tenants t where t.id = v.tenant_id),
    'subtotal', b.subtotal, 'discount', b.discount, 'discount_reason', v.discount_reason,
    'service_pct', b.service_pct, 'service_fee', b.service_fee, 'service_custom', v.service_fee_pct is not null,
    'total', case when v.status = 'closed' then v.total else b.total end,
    'paid', case when v.status = 'closed' then coalesce(v.paid_amount, b.paid) else b.paid end,
    'paid_rounds', case when v.status = 'open' then b.paid_rounds else 0 end,
    'balance', case when v.status = 'open' then b.balance else greatest(coalesce(v.total, 0) - coalesce(v.paid_amount, 0), 0) end, 'rounds', b.rounds, 'close_reason', v.close_reason,
    'pending_kitchen', exists (select 1 from public.orders o where o.tenant_id = v.tenant_id and o.table_session_id = v.id
                                  and o.status in ('pending', 'confirmed', 'preparing')),
    'settings', jsonb_build_object('service_fee_enabled', coalesce(v_set.service_fee_enabled, false),
                                   'service_fee_pct', coalesce(v_set.service_fee_pct, 10)),
    'payment_methods', (select to_jsonb(array(select m from unnest(ts.payment_methods) m where m <> 'tab'))
                          from public.tenant_settings ts where ts.tenant_id = v.tenant_id),
    'can_manage', v_manage,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', oi.id, 'round', o.number, 'name', oi.name, 'quantity', oi.quantity, 'total', oi.total,
                 'addons', oi.addons, 'notes', oi.notes, 'round_paid', o.payment_status = 'paid',
                 'paid_quantity', coalesce((select sum(pi.quantity) from public.table_payment_items pi
                                             join public.table_payments p on p.id = pi.payment_id and p.status = 'paid'
                                            where pi.order_item_id = oi.id), 0))
               order by o.created_at, oi.id)
             from public.orders o join public.order_items oi on oi.order_id = o.id
            where o.tenant_id = v.tenant_id and o.table_session_id = v.id and o.status <> 'cancelled'), '[]'::jsonb),
    'payments', case when v_manage then coalesce((select jsonb_agg(jsonb_build_object(
                 'id', p.id, 'amount', p.amount, 'method', p.method, 'tendered', p.tendered, 'change', p.change_amount,
                 'split_kind', p.split_kind, 'split_parts', p.split_parts, 'status', p.status, 'created_at', p.created_at,
                 'refunded_at', p.refunded_at, 'refund_reason', p.refund_reason,
                 'by', (select coalesce(nullif(trim(tu.display_name), ''), pr.full_name) from public.tenant_users tu
                          left join public.profiles pr on pr.id = tu.user_id where tu.tenant_id = p.tenant_id and tu.user_id = p.received_by))
               order by p.created_at)
             from public.table_payments p where p.tenant_id = v.tenant_id and p.session_id = v.id), '[]'::jsonb) end);
end $$;

-- Registrar um pagamento (parcial ou o saldo). Divisão por itens: o valor é calculado no servidor
-- (itens × proporção da taxa/desconto) e os itens não podem ser pagos duas vezes.
create or replace function public.add_table_payment(p_session uuid, p_amount numeric, p_method text,
  p_tendered numeric default null, p_split_kind text default 'amount', p_split_parts int default null, p_items jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; b record; v_amount numeric; v_p public.table_payments; v_it jsonb; v_oi public.order_items;
  v_q int; v_paidq int; v_items_value numeric := 0; v_factor numeric;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  if coalesce(p_split_kind, '') not in ('full', 'equal', 'items', 'amount') then raise exception 'Tipo de divisão inválido' using errcode = '22023'; end if;
  if p_split_kind = 'equal' and (p_split_parts is null or p_split_parts < 2 or p_split_parts > 50) then
    raise exception 'Informe em quantas partes a conta foi dividida (2 a 50)' using errcode = '22023';
  end if;
  select * into b from private.table_bill_numbers(v);
  if b.balance <= 0.004 then raise exception 'Esta conta já está paga' using errcode = '22023'; end if;

  if p_split_kind = 'items' then
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
      raise exception 'Escolha os itens deste pagamento' using errcode = '22023';
    end if;
    if (select count(distinct x->>'id') from jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items) then
      raise exception 'Item repetido neste pagamento' using errcode = '22023';
    end if;
    v_factor := case when b.subtotal > 0 then b.total / b.subtotal else 1 end;
    for v_it in select * from jsonb_array_elements(p_items) loop
      select oi.* into v_oi from public.order_items oi join public.orders o on o.id = oi.order_id
       where oi.id = (v_it->>'id')::uuid and o.tenant_id = v.tenant_id and o.table_session_id = v.id
         and o.status <> 'cancelled' and o.payment_status <> 'paid'
       for update of oi;
      if v_oi.id is null then raise exception 'Item não encontrado nesta conta' using errcode = 'P0002'; end if;
      v_q := coalesce((v_it->>'quantity')::int, v_oi.quantity);
      select coalesce(sum(pi.quantity), 0) into v_paidq from public.table_payment_items pi
        join public.table_payments p on p.id = pi.payment_id and p.status = 'paid' where pi.order_item_id = v_oi.id;
      if v_q < 1 or v_q > v_oi.quantity - v_paidq then
        raise exception '% já foi pago ou a quantidade é maior que a pedida', v_oi.name using errcode = '22023';
      end if;
      v_items_value := v_items_value + v_oi.total * v_q / v_oi.quantity;
    end loop;
    v_amount := least(round(v_items_value * v_factor, 2), b.balance);
  else
    if p_amount is null or p_amount <= 0 then raise exception 'Informe o valor do pagamento' using errcode = '22023'; end if;
    v_amount := round(p_amount, 2);
    if v_amount > round(b.balance, 2) then
      raise exception 'O valor é maior que o saldo da conta (%)', private.brl(b.balance) using errcode = '22023';
    end if;
  end if;

  v_p := private.add_table_payment(v, v_amount, p_method, p_tendered, p_split_kind, case when p_split_kind = 'equal' then p_split_parts end);
  if p_split_kind = 'items' then
    insert into public.table_payment_items(tenant_id, payment_id, order_item_id, quantity)
    select v.tenant_id, v_p.id, (x->>'id')::uuid, coalesce((x->>'quantity')::int, oi.quantity)
      from jsonb_array_elements(p_items) x join public.order_items oi on oi.id = (x->>'id')::uuid;
  end if;
  return jsonb_build_object('payment_id', v_p.id, 'amount', v_p.amount, 'change', v_p.change_amount,
                            'balance', round(b.balance - v_amount, 2));
end $$;

-- Estornar um pagamento da comanda aberta: o pagamento fica registrado como estornado, a receita
-- é cancelada no Financeiro e o valor volta para o saldo.
create or replace function public.refund_table_payment(p_payment uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_p public.table_payments; v public.table_sessions; v_reason text := nullif(trim(p_reason), '');
begin
  select * into v_p from public.table_payments where id = p_payment;
  if v_p.id is null or not private.is_tenant_member(v_p.tenant_id) then raise exception 'Pagamento não encontrado' using errcode = 'P0002'; end if;
  v := private.lock_table_session(v_p.session_id, 'tables.manage');
  select * into v_p from public.table_payments where id = p_payment for update;
  if v.status <> 'open' then raise exception 'A conta já foi fechada: o estorno não pode ser feito por aqui' using errcode = '22023'; end if;
  if v_p.status <> 'paid' then raise exception 'Este pagamento já foi estornado' using errcode = '22023'; end if;
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 200 then
    raise exception 'Informe o motivo do estorno' using errcode = '22023';
  end if;
  update public.table_payments set status = 'refunded', refunded_by = auth.uid(), refunded_at = now(), refund_reason = v_reason
   where id = v_p.id;
  update public.financial_transactions set status = 'cancelled'
   where tenant_id = v_p.tenant_id and table_payment_id = v_p.id and status <> 'cancelled';
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (v.tenant_id, v.id, 'payment_refunded', auth.uid(),
          jsonb_build_object('amount', v_p.amount, 'method', v_p.method, 'reason', v_reason));
  return jsonb_build_object('payment_id', v_p.id, 'status', 'refunded');
end $$;

-- Desconto da comanda (valor ou %), com motivo e quem aplicou. 0 remove o desconto.
create or replace function public.set_table_discount(p_session uuid, p_amount numeric default null, p_percent numeric default null,
                                                     p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; b record; v_amount numeric; v_reason text := nullif(trim(p_reason), ''); v_after public.table_sessions; a record;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  if (p_amount is null) = (p_percent is null) then raise exception 'Informe o desconto em valor ou em porcentagem' using errcode = '22023'; end if;
  select * into b from private.table_bill_numbers(v);
  if p_percent is not null then
    if p_percent < 0 or p_percent > 100 then raise exception 'Porcentagem de 0 a 100' using errcode = '22023'; end if;
    v_amount := round(b.subtotal * p_percent / 100, 2);
  else
    if p_amount < 0 then raise exception 'Desconto inválido' using errcode = '22023'; end if;
    v_amount := round(p_amount, 2);
  end if;
  if v_amount > b.subtotal then raise exception 'O desconto é maior que o consumo' using errcode = '22023'; end if;
  if v_amount > 0 and (v_reason is null or length(v_reason) < 3 or length(v_reason) > 200) then
    raise exception 'Informe o motivo do desconto' using errcode = '22023';
  end if;
  update public.table_sessions set discount_amount = v_amount,
         discount_reason = case when v_amount > 0 then v_reason end,
         discount_by = case when v_amount > 0 then auth.uid() end,
         discount_at = case when v_amount > 0 then now() end
   where id = v.id returning * into v_after;
  select * into a from private.table_bill_numbers(v_after);
  if a.balance < -0.004 then
    raise exception 'Com esse desconto o total fica menor que o já pago. Estorne um pagamento antes.' using errcode = '22023';
  end if;
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (v.tenant_id, v.id, 'discount_set', auth.uid(),
          jsonb_strip_nulls(jsonb_build_object('amount', v_amount, 'reason', case when v_amount > 0 then v_reason end)));
  return jsonb_build_object('discount', v_amount, 'total', a.total, 'balance', a.balance);
end $$;

-- Taxa de serviço desta comanda: % (0 tira a taxa) ou nulo para voltar ao padrão da loja.
create or replace function public.set_table_service_fee(p_session uuid, p_pct numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_after public.table_sessions; a record;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  if p_pct is not null and (p_pct < 0 or p_pct > 30) then raise exception 'Taxa de serviço de 0 a 30%%' using errcode = '22023'; end if;
  update public.table_sessions set service_fee_pct = p_pct where id = v.id returning * into v_after;
  select * into a from private.table_bill_numbers(v_after);
  if a.balance < -0.004 then
    raise exception 'Sem a taxa o total fica menor que o já pago. Estorne um pagamento antes.' using errcode = '22023';
  end if;
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (v.tenant_id, v.id, 'service_fee_set', auth.uid(), jsonb_build_object('pct', a.service_pct, 'amount', a.service_fee));
  return jsonb_build_object('service_pct', a.service_pct, 'service_fee', a.service_fee, 'total', a.total, 'balance', a.balance);
end $$;

-- Fechar a conta. Só fecha quitada; com saldo, exige motivo (fica na linha do tempo).
-- Comanda sem rodadas e sem pagamentos é cancelada, como antes.
create or replace function public.settle_table(p_session uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; b record; v_reason text := nullif(trim(p_reason), '');
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  perform 1 from public.orders where tenant_id = v.tenant_id and table_session_id = v.id for update;
  select * into b from private.table_bill_numbers(v);
  if b.rounds = 0 and not exists (select 1 from public.table_payments where tenant_id = v.tenant_id and session_id = v.id and status = 'paid') then
    update public.table_sessions set status = 'cancelled', closed_by = auth.uid(), closed_at = now(), total = 0 where id = v.id;
    return jsonb_build_object('status', 'cancelled', 'total', 0, 'rounds', 0);
  end if;
  if exists (select 1 from public.orders where tenant_id = v.tenant_id and table_session_id = v.id
                and status in ('pending', 'confirmed', 'preparing')) then
    raise exception 'Há rodadas ainda em preparo nesta mesa' using errcode = '22023';
  end if;
  if b.balance > 0.004 then
    if v_reason is null then
      raise exception 'Ainda falta receber % para fechar a conta', private.brl(b.balance) using errcode = '22023';
    end if;
    if length(v_reason) < 3 or length(v_reason) > 200 then raise exception 'Motivo do fechamento com saldo: 3 a 200 caracteres' using errcode = '22023'; end if;
  else
    v_reason := null;
  end if;
  return private.settle_session(v, v_reason);
end $$;

-- Fechamento rápido (mesmas chaves de antes): paga o saldo restante com a forma escolhida e fecha.
create or replace function public.close_table(p_session uuid, p_payment_method text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; b record;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  perform 1 from public.orders where tenant_id = v.tenant_id and table_session_id = v.id for update;
  select * into b from private.table_bill_numbers(v);
  if b.rounds = 0 and not exists (select 1 from public.table_payments where tenant_id = v.tenant_id and session_id = v.id and status = 'paid') then
    update public.table_sessions set status = 'cancelled', closed_by = auth.uid(), closed_at = now(), total = 0 where id = v.id;
    return jsonb_build_object('status', 'cancelled', 'total', 0, 'rounds', 0);
  end if;
  if exists (select 1 from public.orders where tenant_id = v.tenant_id and table_session_id = v.id
                and status in ('pending', 'confirmed', 'preparing')) then
    raise exception 'Há rodadas ainda em preparo nesta mesa' using errcode = '22023';
  end if;
  if b.balance > 0.004 then
    perform private.add_table_payment(v, round(b.balance, 2), p_payment_method, null, 'full', null);
  end if;
  return private.settle_session(v, null);
end $$;

-- Configuração da taxa de serviço da loja (gerente/proprietário).
create or replace function public.save_table_billing_settings(p_tenant uuid, p_service_fee_enabled boolean, p_service_fee_pct numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'tables.manage');
  if p_service_fee_enabled is null then raise exception 'Informe se a taxa de serviço fica ligada' using errcode = '22023'; end if;
  if p_service_fee_pct is null or p_service_fee_pct <= 0 or p_service_fee_pct > 30 then
    raise exception 'Taxa de serviço de 0,01 a 30%%' using errcode = '22023';
  end if;
  insert into public.table_billing_settings(tenant_id, service_fee_enabled, service_fee_pct)
  values (p_tenant, p_service_fee_enabled, round(p_service_fee_pct, 2))
  on conflict (tenant_id) do update set service_fee_enabled = excluded.service_fee_enabled,
    service_fee_pct = excluded.service_fee_pct, updated_at = now();
  return jsonb_build_object('service_fee_enabled', p_service_fee_enabled, 'service_fee_pct', round(p_service_fee_pct, 2));
end $$;

revoke all on function public.table_bill(uuid),
  public.add_table_payment(uuid, numeric, text, numeric, text, int, jsonb),
  public.refund_table_payment(uuid, text), public.set_table_discount(uuid, numeric, numeric, text),
  public.set_table_service_fee(uuid, numeric), public.settle_table(uuid, text),
  public.save_table_billing_settings(uuid, boolean, numeric)
  from public, anon;
grant execute on function public.table_bill(uuid),
  public.add_table_payment(uuid, numeric, text, numeric, text, int, jsonb),
  public.refund_table_payment(uuid, text), public.set_table_discount(uuid, numeric, numeric, text),
  public.set_table_service_fee(uuid, numeric), public.settle_table(uuid, text),
  public.save_table_billing_settings(uuid, boolean, numeric)
  to authenticated, service_role;
