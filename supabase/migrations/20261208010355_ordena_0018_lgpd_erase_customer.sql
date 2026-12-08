-- LGPD (art. 18, VI): exclusão de dados de um cliente final a pedido do titular.
-- Antes, excluir o cliente no CRM apagava só o cadastro: nome, telefone e endereço continuavam nos pedidos.
-- Agora os pedidos são anonimizados (valores e itens ficam, para fins contábeis e fiscais) e o cadastro,
-- endereços e interações são apagados. O registro de auditoria não guarda dados pessoais.
create or replace function public.erase_customer(p_customer uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.customers;
  v_orders int;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then raise exception 'Cliente não encontrado' using errcode = 'P0002'; end if;
  perform private.require_can(v_c.tenant_id, 'customers.delete');

  -- pedidos ligados ao cadastro ou feitos com o mesmo telefone na mesma loja
  with alvo as (
    select id from public.orders
     where tenant_id = v_c.tenant_id and (customer_id = v_c.id or customer_phone = v_c.phone)
  ), upd as (
    update public.orders o
       set customer_name = 'Cliente removido (LGPD)', customer_phone = '', address = null, notes = null
     where o.id in (select id from alvo)
    returning o.id
  ), d as (
    update public.deliveries set notes = null where order_id in (select id from upd) returning 1
  ), h as (
    update public.order_status_history set note = null where order_id in (select id from upd) returning 1
  )
  select count(*) into v_orders from upd;

  delete from public.customers where id = v_c.id; -- endereços e interações vão em cascata

  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, reason)
  values (v_c.tenant_id, (select auth.uid()), 'lgpd_erasure', 'customers', v_c.id::text,
          format('Dados do cliente excluídos a pedido do titular; %s pedido(s) anonimizado(s)', v_orders));

  return jsonb_build_object('orders_anonymized', v_orders);
end $$;

revoke execute on function public.erase_customer(uuid) from public, anon;
grant execute on function public.erase_customer(uuid) to authenticated;
