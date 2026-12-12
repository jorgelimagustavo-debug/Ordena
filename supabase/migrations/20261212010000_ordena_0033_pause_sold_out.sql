-- =============================================================================
-- ORDENA — Migration 0033: "Pausar a loja agora" e "Esgotado hoje"
-- Estritamente aditiva e restritiva:
--   * 3 colunas novas, todas nulas por padrão (nulo = comportamento atual, nada muda);
--   * a pausa só FECHA (is_open = false enquanto ativa); nunca abre fora do horário;
--   * "esgotado hoje" só BLOQUEIA o item até a meia-noite local da loja; depois volta sozinho;
--   * nenhuma tabela, índice ou política de RLS existente é alterada ou removida;
--   * funções existentes recebem apenas uma checagem a mais (patch sobre a definição atual,
--     falha se o trecho esperado não existir).
-- Pedido lançado no balcão (create_manual_order) não é afetado pela pausa; item esgotado
-- hoje também não pode ser vendido no balcão (mesma regra do servidor para todos).
-- =============================================================================

alter table public.tenant_settings add column if not exists paused_until timestamptz;
alter table public.products        add column if not exists sold_out_until timestamptz;
alter table public.combos          add column if not exists sold_out_until timestamptz;

comment on column public.tenant_settings.paused_until is
  'Pausa temporária dos pedidos online: ativa enquanto now() < paused_until (infinity = até retomar). Nulo = sem pausa.';
comment on column public.products.sold_out_until is
  'Esgotado hoje: indisponível enquanto now() < sold_out_until (meia-noite local). Nulo = disponível.';
comment on column public.combos.sold_out_until is
  'Esgotado hoje: indisponível enquanto now() < sold_out_until (meia-noite local). Nulo = disponível.';

-- Loja pausada agora?
create or replace function private.is_paused(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.paused_until > now() from public.tenant_settings s where s.tenant_id = p_tenant), false);
$$;
revoke all on function private.is_paused(uuid) from public, anon, authenticated;

-- Pausar / retomar (painel). p_minutes: null = até retomar; 0 = retomar agora; 1..720 = por N minutos.
create or replace function public.set_store_pause(p_tenant uuid, p_minutes int default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz;
begin
  if not (private.has_permission(p_tenant, 'settings.edit') or private.has_permission(p_tenant, 'orders.confirm')) then
    raise exception 'Sem permissão para pausar a loja' using errcode = '42501';
  end if;
  if p_minutes is not null and (p_minutes < 0 or p_minutes > 720) then
    raise exception 'Tempo de pausa inválido' using errcode = '22023';
  end if;
  v_until := case when p_minutes is null then 'infinity'::timestamptz
                  when p_minutes = 0 then null
                  else now() + make_interval(mins => p_minutes) end;
  update public.tenant_settings set paused_until = v_until where tenant_id = p_tenant;
  if not found then raise exception 'Loja não encontrada' using errcode = 'P0002'; end if;
  return jsonb_build_object('paused', v_until is not null, 'paused_until', v_until);
end $$;

-- Marcar / desmarcar "esgotado hoje" num produto ou combo (exatamente um dos dois).
create or replace function public.set_sold_out_today(p_tenant uuid, p_product uuid default null, p_combo uuid default null,
                                                     p_sold_out boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tz text; v_until timestamptz;
begin
  if not (private.has_permission(p_tenant, 'products.edit') or private.has_permission(p_tenant, 'kitchen.update')) then
    raise exception 'Sem permissão para alterar a disponibilidade' using errcode = '42501';
  end if;
  if (p_product is null) = (p_combo is null) then
    raise exception 'Informe um produto ou um combo' using errcode = '22023';
  end if;
  select coalesce(timezone, 'America/Sao_Paulo') into v_tz from public.tenants where id = p_tenant;
  -- até a próxima meia-noite no fuso da loja
  v_until := case when p_sold_out
                  then (date_trunc('day', now() at time zone v_tz) + interval '1 day') at time zone v_tz end;
  if p_product is not null then
    update public.products set sold_out_until = v_until where id = p_product and tenant_id = p_tenant;
  else
    update public.combos set sold_out_until = v_until where id = p_combo and tenant_id = p_tenant;
  end if;
  if not found then raise exception 'Item não encontrado' using errcode = 'P0002'; end if;
  return jsonb_build_object('sold_out', v_until is not null, 'sold_out_until', v_until);
end $$;

revoke all on function public.set_store_pause(uuid, int), public.set_sold_out_today(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.set_store_pause(uuid, int), public.set_sold_out_today(uuid, uuid, uuid, boolean) to authenticated, service_role;

do $$
declare d text; n text;
begin
  -- 1) Loja aberta? A pausa ativa fecha antes de qualquer outra regra (inclusive o "forçar aberta").
  d := pg_get_functiondef('private.is_open(uuid)'::regprocedure);
  n := replace(d, $r$  select * into v_s from public.tenant_settings where tenant_id = p_tenant;
  if v_s.is_open_override is not null$r$, $r$  select * into v_s from public.tenant_settings where tenant_id = p_tenant;
  if v_s.paused_until > now() then return false; end if;
  if v_s.is_open_override is not null$r$);
  if n = d then raise exception 'is_open: trecho não encontrado'; end if;
  execute n;

  -- 2) Vitrine: informa a pausa e marca itens esgotados hoje (out_of_stock continua valendo para o que já existia).
  d := pg_get_functiondef('private.storefront_payload(uuid)'::regprocedure);
  n := replace(d, $r$    'is_open', private.is_open(v_t.id),$r$,
                  $r$    'is_open', private.is_open(v_t.id),
    'paused', coalesce(v_s.paused_until > now(), false),
    'paused_until', case when v_s.paused_until > now() and v_s.paused_until <> 'infinity'::timestamptz then v_s.paused_until end,$r$);
  if n = d then raise exception 'storefront_payload: trecho is_open não encontrado'; end if;
  d := n;
  n := replace(d, $r$                 'out_of_stock', p.track_stock and p.stock_qty <= 0 and private.has_feature(v_t.id, 'inventory_management'),$r$,
                  $r$                 'out_of_stock', (p.track_stock and p.stock_qty <= 0 and private.has_feature(v_t.id, 'inventory_management'))
                                 or coalesce(p.sold_out_until > now(), false),
                 'sold_out_today', coalesce(p.sold_out_until > now(), false),$r$);
  if n = d then raise exception 'storefront_payload: trecho out_of_stock não encontrado'; end if;
  d := n;
  n := replace(d, $r$                 'price', cb.price, 'image_path', cb.image_path,$r$,
                  $r$                 'price', cb.price, 'image_path', cb.image_path,
                 'sold_out_today', coalesce(cb.sold_out_until > now(), false),$r$);
  if n = d then raise exception 'storefront_payload: trecho do combo não encontrado'; end if;
  execute n;

  -- 3) Preço/validação do pedido (vitrine, cotação e balcão): item esgotado hoje é recusado.
  d := pg_get_functiondef('private.price_order(uuid, jsonb, text, uuid, text, boolean)'::regprocedure);
  n := replace(d, $r$      if v_cb.id is null then raise exception 'Combo indisponível' using errcode = '22023'; end if;$r$,
                  $r$      if v_cb.id is null then raise exception 'Combo indisponível' using errcode = '22023'; end if;
      if v_cb.sold_out_until > now() then
        raise exception '% está esgotado hoje', v_cb.name using errcode = '22023';
      end if;$r$);
  if n = d then raise exception 'price_order: trecho do combo não encontrado'; end if;
  d := n;
  n := replace(d, $r$    if v_p.id is null then raise exception 'Produto indisponível' using errcode = '22023'; end if;$r$,
                  $r$    if v_p.id is null then raise exception 'Produto indisponível' using errcode = '22023'; end if;
    if v_p.sold_out_until > now() then
      raise exception '% está esgotado hoje', v_p.name using errcode = '22023';
    end if;$r$);
  if n = d then raise exception 'price_order: trecho do produto não encontrado'; end if;
  execute n;

  -- 4) Pedido da vitrine: mensagem clara quando a loja está pausada (a checagem de horário continua igual).
  d := pg_get_functiondef('public.place_order(text, text, text, text, text, jsonb, jsonb, uuid, numeric, text, text)'::regprocedure);
  n := replace(d, $r$  if not private.is_open(v_t.id) then
    raise exception 'A loja está fechada no momento' using errcode = '22023';$r$,
                  $r$  if private.is_paused(v_t.id) then
    raise exception 'A loja pausou os pedidos por alguns instantes. Tente novamente em breve.' using errcode = '22023';
  end if;
  if not private.is_open(v_t.id) then
    raise exception 'A loja está fechada no momento' using errcode = '22023';$r$);
  if n = d then raise exception 'place_order: trecho is_open não encontrado'; end if;
  execute n;
end $$;
