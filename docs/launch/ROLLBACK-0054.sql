-- Reversão da migration 0054. NÃO é migration: só rodar se for preciso desfazer, com autorização do proprietário.
-- Restaura erase_customer exatamente como está em produção hoje (versão da 0018, conferida em 24/12/2026,
-- md5 do pg_get_functiondef = b31f3c3ffb2f7a451342887688252d58) e remove as tabelas e funções novas.
-- Atenção: apagar legal_acceptances apaga os aceites registrados; antes da publicação de documentos não há nenhum.
begin;
create or replace function public.erase_customer(p_customer uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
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
end $function$;
revoke execute on function public.erase_customer(uuid) from public, anon;
grant execute on function public.erase_customer(uuid) to authenticated;

drop function if exists public.pending_legal_documents();
drop function if exists public.accept_legal_documents(uuid[], text);
drop function if exists public.create_legal_draft(text, text, text, text, boolean);
drop function if exists public.publish_legal_document(uuid, text, timestamptz, text);
drop table if exists public.legal_acceptances;
drop table if exists public.legal_documents;
commit;
