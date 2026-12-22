-- =============================================================================
-- Reservas de Mesa (migration 0043): horários livres no fuso da loja, mesa automática ou escolhida,
-- trava de conflito, editar, cancelar, "não veio", Sentar (vira comanda), contato protegido e RLS.
-- Roda no banco LOCAL descartável do test:db, só com lojas criadas pelos testes. Nunca a morge.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
call test.su();

do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 99_reservations.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva ------------------------------------------------------------------------------------
select test.ok('RLS ligada nas tabelas novas',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.table_reservations'::regclass, 'public.reservation_settings'::regclass)));
select test.ok('nenhuma permissão nova e nenhum recurso novo de plano',
  (select count(*) = 3 from public.permissions where key like 'tables.%')
  and not exists (select 1 from public.permissions where key ilike '%reserv%')
  and not exists (select 1 from public.feature_catalog where key ilike '%reserv%'));
select test.ok('configurações da loja (tenant_settings) sem coluna nova',
  not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tenant_settings' and column_name ilike '%reserv%'));
select test.ok('Garçom continua só com ver e lançar nas mesas',
  (select array_agg(permission_key order by permission_key) from public.role_templates where base_role = 'waiter') = array['tables.create', 'tables.view']);
select test.ok('equipe não grava direto nas reservas (só pelas funções)',
  not has_table_privilege('authenticated', 'public.table_reservations', 'INSERT')
  and not has_table_privilege('authenticated', 'public.table_reservations', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.table_reservations', 'DELETE')
  and not has_table_privilege('authenticated', 'public.reservation_settings', 'INSERT')
  and not has_table_privilege('anon', 'public.table_reservations', 'SELECT'));

create function test.rv_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(d)::text, '' order by d.id) from public.dining_tables d where d.tenant_id not in (test.get('rv_T')::uuid, test.get('rv_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.table_sessions s where s.tenant_id not in (test.get('rv_T')::uuid, test.get('rv_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.customers c where c.tenant_id not in (test.get('rv_T')::uuid, test.get('rv_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(t)::text, '' order by t.tenant_id) from public.tenant_settings t where t.tenant_id not in (test.get('rv_T')::uuid, test.get('rv_U')::uuid)), '')
          || coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp
                        where rp.tenant_id not in (test.get('rv_T')::uuid, test.get('rv_U')::uuid)), '')) $$;
create function test.rv_slots(p_guests int, p_date text default 'rv_D', p_exclude text default null) returns jsonb language sql security definer as
  $$ select public.reservation_slots(test.get('rv_T')::uuid, test.get(p_date)::date, p_guests, test.get(p_exclude)::uuid) $$;
create function test.rv_slot(p_slots jsonb, p_time text) returns jsonb language sql immutable as
  $$ select s from jsonb_array_elements(p_slots->'slots') s where s->>'time' = p_time $$;
create function test.rv_labels(p_slot jsonb) returns text[] language sql immutable as
  $$ select coalesce(array_agg(t->>'label' order by ord), '{}') from jsonb_array_elements(p_slot->'tables') with ordinality x(t, ord) $$;
create function test.rv_save(p_name text, p_guests int, p_time text, p_table text default null, p_phone text default null,
                             p_email text default null, p_notes text default null, p_id text default null, p_date text default 'rv_D')
  returns jsonb language sql security definer as
  $$ select public.save_reservation(test.get('rv_T')::uuid, p_name, p_guests, test.get(p_date)::date, p_time, test.get(p_table)::uuid,
                                    p_phone, p_email, p_notes, test.get(p_id)::uuid) $$;
create function test.rv_day(p_date text default 'rv_D') returns jsonb language sql security definer as
  $$ select public.reservations_day(test.get('rv_T')::uuid, test.get(p_date)::date) $$;
create function test.rv_item(p_day jsonb, p_id text) returns jsonb language sql stable as
  $$ select r from jsonb_array_elements(p_day->'reservations') r where r->>'id' = test.get(p_id) $$;
-- Reserva no quadro do dia em que ela começa, no fuso da loja: reservas marcadas em "agora ± minutos" podem cair
-- no dia anterior ou no seguinte perto da meia-noite, então o teste não pode supor que estão no quadro de hoje.
create function test.rv_on(p_id text) returns jsonb language sql security definer as $$
  select test.rv_item(public.reservations_day(r.tenant_id, (r.starts_at at time zone t.timezone)::date), p_id)
    from public.table_reservations r join public.tenants t on t.id = r.tenant_id where r.id = test.get(p_id)::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja PRO 24 h (dono, gerente, atendente, garçom, cozinha) e loja BASIC de outra pessoa.
insert into auth.users(email) values ('rv.owner@t.local'), ('rv.man@t.local'), ('rv.att@t.local'), ('rv.wai@t.local'),
  ('rv.kit@t.local'), ('rv.other@t.local');
call test.login('rv.owner@t.local');
insert into test.ctx values ('rv_T', public.create_tenant('Bistrô Reservas', 'bistro-reservas-rv', '41999996001', 'pro', 'restaurante')::text);
select public.add_member(test.get('rv_T')::uuid, 'rv.man@t.local', (select id from public.roles where tenant_id = test.get('rv_T')::uuid and key = 'manager'), 'Gerente Rui');
select public.add_member(test.get('rv_T')::uuid, 'rv.att@t.local', (select id from public.roles where tenant_id = test.get('rv_T')::uuid and key = 'attendant'), 'Atendente Lia');
select public.add_member(test.get('rv_T')::uuid, 'rv.wai@t.local', (select id from public.roles where tenant_id = test.get('rv_T')::uuid and key = 'waiter'), 'Garçom Téo');
select public.add_member(test.get('rv_T')::uuid, 'rv.kit@t.local', (select id from public.roles where tenant_id = test.get('rv_T')::uuid and key = 'kitchen'), 'Cozinha Bel');
call test.login('rv.other@t.local');
insert into test.ctx values ('rv_U', public.create_tenant('Outro Bistrô', 'outro-bistro-rv', '41999996002', 'basic', 'restaurante')::text);
call test.su();
insert into test.ctx values ('rv_fp0', test.rv_fp());
update public.tenants set timezone = 'America/Sao_Paulo' where id in (test.get('rv_T')::uuid, test.get('rv_U')::uuid);
update public.tenant_settings set opening_hours = (select jsonb_object_agg(d, '[["00:00","00:00"]]'::jsonb)
                                                     from unnest(array['sun','mon','tue','wed','thu','fri','sat']) d)
 where tenant_id = test.get('rv_T')::uuid;
insert into public.customers(tenant_id, name, phone) values (test.get('rv_T')::uuid, 'Cliente Fiel', '5541988887777');
insert into public.dining_tables(tenant_id, label, sort_order, capacity, is_active) values
  (test.get('rv_T')::uuid, 'Mesa 1', 1, 2, true), (test.get('rv_T')::uuid, 'Mesa 2', 2, 4, true),
  (test.get('rv_T')::uuid, 'Mesa 3', 3, 6, true), (test.get('rv_T')::uuid, 'Mesa 4', 4, null, true),
  (test.get('rv_T')::uuid, 'Mesa 5', 5, 8, false),
  (test.get('rv_U')::uuid, 'Mesa U', 1, 4, true);
insert into test.ctx select 'rv_'||replace(lower(label), ' ', ''), id::text from public.dining_tables where tenant_id in (test.get('rv_T')::uuid, test.get('rv_U')::uuid);
insert into test.ctx values ('rv_D', ((now() at time zone 'America/Sao_Paulo')::date + 2)::text),
  ('rv_today', ((now() at time zone 'America/Sao_Paulo')::date)::text),
  ('rv_yesterday', ((now() at time zone 'America/Sao_Paulo')::date - 1)::text),
  ('rv_far', ((now() at time zone 'America/Sao_Paulo')::date + 61)::text),
  ('rv_limit', ((now() at time zone 'America/Sao_Paulo')::date + 60)::text);

-- 1. Horários livres ------------------------------------------------------------------------------
call test.login('rv.wai@t.local');
select test.ok('loja 24 h: 48 horários de 30 em 30 min no dia, de 00:00 a 23:30',
  jsonb_array_length(test.rv_slots(2)->'slots') = 48 and (test.rv_slots(2)->'slots'->0->>'time') = '00:00'
  and (test.rv_slots(2)->'slots'->47->>'time') = '23:30');
select test.ok('horário no fuso da loja (19:00 em São Paulo) e reserva de 2 h por padrão',
  (test.rv_slot(test.rv_slots(2), '19:00')->>'starts_at')::timestamptz = (test.get('rv_D')::date + time '19:00') at time zone 'America/Sao_Paulo'
  and (test.rv_slot(test.rv_slots(2), '19:00')->>'ends_at')::timestamptz = ((test.get('rv_D')::date + time '21:00') at time zone 'America/Sao_Paulo'));
select test.ok('mesas livres da menor para a maior; sem lugares cadastrados por último; desativada e comanda fora',
  test.rv_labels(test.rv_slot(test.rv_slots(2), '19:00')) = array['Mesa 1', 'Mesa 2', 'Mesa 3', 'Mesa 4']);
select test.ok('5 pessoas: só mesas que comportam (e a sem lugares cadastrados)',
  test.rv_labels(test.rv_slot(test.rv_slots(5), '19:00')) = array['Mesa 3', 'Mesa 4']);
select test.ok('hoje: só horários que ainda não passaram',
  -- depois do último horário do dia (23:30) a lista fica vazia: também vale
  (select coalesce(bool_and((s->>'starts_at')::timestamptz > now()), true) from jsonb_array_elements(test.rv_slots(2, 'rv_today')->'slots') s));
select test.ok('dia que já passou e além da antecedência (60 dias): sem horários, motivo fora do período',
  jsonb_array_length(test.rv_slots(2, 'rv_yesterday')->'slots') = 0 and test.rv_slots(2, 'rv_yesterday')->>'reason' = 'out_of_range'
  and test.rv_slots(2, 'rv_far')->>'reason' = 'out_of_range' and jsonb_array_length(test.rv_slots(2, 'rv_limit')->'slots') = 48);
select test.ok('com horários, motivo vazio; informa hoje, limite e fuso',
  test.rv_slots(2)->'reason' = 'null'::jsonb and test.rv_slots(2)->>'timezone' = 'America/Sao_Paulo'
  and test.rv_slots(2)->>'today' = test.get('rv_today'));
select test.fails('pessoas inválidas', $$select test.rv_slots(0)$$, '22023');

-- 2. Criar ---------------------------------------------------------------------------------------
insert into test.ctx values ('rv_a', test.rv_save('Ana Souza', 2, '19:00', p_phone => '(41) 98888-7777', p_email => ' Ana@Exemplo.COM ', p_notes => 'Aniversário')->>'id');
call test.su();
select test.ok('garçom reserva: mesa automática = menor que comporta (Mesa 1), quem criou registrado',
  (select dt.label = 'Mesa 1' and r.created_by = test.uid('rv.wai@t.local') and r.status = 'booked' and r.guests = 2
     from public.table_reservations r join public.dining_tables dt on dt.id = r.table_id where r.id = test.get('rv_a')::uuid));
select test.ok('telefone liga ao cliente já cadastrado (sem criar outro) e e-mail fica guardado em minúsculas',
  (select customer_id is not null and customer_phone = '5541988887777' and customer_email = 'ana@exemplo.com'
     from public.table_reservations where id = test.get('rv_a')::uuid)
  and (select count(*) = 1 from public.customers where tenant_id = test.get('rv_T')::uuid));
call test.login('rv.wai@t.local');
insert into test.ctx values ('rv_b', test.rv_save('Bruno', 2, '19:00')->>'id');
select test.ok('segunda reserva às 19:00 para 2: automática vai para a Mesa 2',
  (test.rv_item(test.rv_day(), 'rv_b')->>'table_label') = 'Mesa 2');
select test.ok('19:00 para 2 agora só oferece Mesa 3 e Mesa 4; 21:00 volta a oferecer a Mesa 1 (sem sobreposição)',
  test.rv_labels(test.rv_slot(test.rv_slots(2), '19:00')) = array['Mesa 3', 'Mesa 4']
  and test.rv_labels(test.rv_slot(test.rv_slots(2), '20:30')) = array['Mesa 3', 'Mesa 4']
  and test.rv_labels(test.rv_slot(test.rv_slots(2), '21:00')) = array['Mesa 1', 'Mesa 2', 'Mesa 3', 'Mesa 4']
  and test.rv_labels(test.rv_slot(test.rv_slots(2), '17:00')) = array['Mesa 1', 'Mesa 2', 'Mesa 3', 'Mesa 4']
  and test.rv_labels(test.rv_slot(test.rv_slots(2), '17:30')) = array['Mesa 3', 'Mesa 4']);
select test.fails('Mesa 1 às 20:00 recusada (sobrepõe a reserva das 19:00)', $$select test.rv_save('Carla', 2, '20:00', 'rv_mesa1')$$, '23P01');
select test.fails('mesa pequena demais recusada (5 pessoas na Mesa 1)', $$select test.rv_save('Grupo', 5, '12:00', 'rv_mesa1')$$, '23P01');
select test.fails('mesa desativada não é reservável', $$select test.rv_save('Grupo', 2, '12:00', 'rv_mesa5')$$, '23P01');
select test.fails('mesa de outra loja: não encontrada', $$select test.rv_save('Intruso', 2, '12:00', 'rv_mesau')$$, 'P0002');
insert into test.ctx values ('rv_c', test.rv_save('Carla', 2, '21:00', 'rv_mesa1')->>'id');
select test.ok('Mesa 1 escolhida às 21:00 (logo depois da outra) aceita', (test.rv_item(test.rv_day(), 'rv_c')->>'table_label') = 'Mesa 1');
insert into test.ctx values ('rv_d', test.rv_save('Duda', 6, '19:00')->>'id');
insert into test.ctx values ('rv_e', test.rv_save('Edu', 3, '19:00')->>'id');
select test.ok('lotou às 19:00: horário some da lista para qualquer quantidade',
  test.rv_slot(test.rv_slots(1), '19:00') is null and test.rv_slot(test.rv_slots(1), '18:30') is null
  and test.rv_slot(test.rv_slots(1), '21:00') is not null);
select test.fails('sem mesa livre no horário: recusado', $$select test.rv_save('Fabi', 2, '19:00')$$, '23P01');
select test.fails('horário fora da grade de 30 min', $$select test.rv_save('Fabi', 2, '19:10')$$, '22023');
select test.fails('horário inválido', $$select test.rv_save('Fabi', 2, '25:00')$$, '22023');
select test.fails('nome obrigatório', $$select test.rv_save('   ', 2, '12:00')$$, '22023');
select test.fails('pessoas de 1 a 99', $$select test.rv_save('Fabi', 0, '12:00')$$, '22023');
select test.fails('e-mail inválido', $$select test.rv_save('Fabi', 2, '12:00', p_email => 'fabi@')$$, '22023');
select test.fails('telefone sem DDD', $$select test.rv_save('Fabi', 2, '12:00', p_phone => '98888')$$, '22023');
select test.fails('observação longa', $$select test.rv_save('Fabi', 2, '12:00', p_notes => repeat('x', 501))$$, '22023');
select test.fails('dia que já passou', $$select test.rv_save('Fabi', 2, '12:00', p_date => 'rv_yesterday')$$, '22023');
select test.fails('além da antecedência máxima', $$select test.rv_save('Fabi', 2, '12:00', p_date => 'rv_far')$$, '22023');

-- 3. Trava no banco (gatilho com advisory lock), mesmo fora das funções ---------------------------
call test.su();
select test.fails('gravação direta sobreposta recusada pelo gatilho',
  format($$insert into public.table_reservations(tenant_id, table_id, customer_name, guests, starts_at, ends_at)
           values (%L, %L, 'Direto', 2, %L, %L)$$, test.get('rv_T'), test.get('rv_mesa1'),
         (test.get('rv_D')::date + time '20:00') at time zone 'America/Sao_Paulo',
         (test.get('rv_D')::date + time '22:00') at time zone 'America/Sao_Paulo'), '23P01');
select test.ok('reservas canceladas não travam: a gravação compara só as confirmadas',
  (select count(*) from public.table_reservations where tenant_id = test.get('rv_T')::uuid and status = 'booked') = 5);

-- 4. Leitura: garçom sem contato, dono com contato -------------------------------------------------
call test.login('rv.wai@t.local');
select test.ok('garçom vê a reserva sem telefone e sem e-mail (e sabe que está ligada ao CRM)',
  (select r->>'customer_name' = 'Ana Souza' and r->'customer_phone' = 'null'::jsonb and r->'customer_email' = 'null'::jsonb
          and (r->>'customer_linked')::boolean and r->>'time' = '19:00' and r->>'end_time' = '21:00' and r->>'notes' = 'Aniversário'
     from (select test.rv_item(test.rv_day(), 'rv_a') r) x)
  and not (test.rv_day()->>'can_contact')::boolean and (test.rv_day()->>'can_create')::boolean and not (test.rv_day()->>'can_manage')::boolean);
select test.ok('garçom não lê a tabela de reservas direto (contato protegido pela RLS)',
  (select count(*) from public.table_reservations) = 0);
select test.ok('reservas do dia em ordem de horário', (select array_agg(r->>'time' order by ord) from jsonb_array_elements(test.rv_day()->'reservations') with ordinality x(r, ord))
  = array['19:00', '19:00', '19:00', '19:00', '21:00']);
call test.login('rv.owner@t.local');
select test.ok('dono vê telefone e e-mail', (test.rv_item(test.rv_day(), 'rv_a')->>'customer_phone') = '5541988887777'
  and (test.rv_item(test.rv_day(), 'rv_a')->>'customer_email') = 'ana@exemplo.com' and (test.rv_day()->>'can_manage')::boolean);
select test.ok('dono lê a tabela direto (vê mesas e clientes)', (select count(*) from public.table_reservations) = 5);
select test.fails('dono também não grava direto', format($$delete from public.table_reservations where id = %L$$, test.get('rv_a')), '42501');
select test.ok('outro dia sem reservas', jsonb_array_length(test.rv_day('rv_today')->'reservations') = 0);
call test.login('rv.kit@t.local');
select test.fails('cozinha não vê reservas', format($$select public.reservations_day(%L)$$, test.get('rv_T')), '42501');
select test.fails('cozinha não vê horários', format($$select public.reservation_slots(%L, %L, 2)$$, test.get('rv_T'), test.get('rv_D')), '42501');

-- 5. Editar --------------------------------------------------------------------------------------
call test.login('rv.wai@t.local');
select test.ok('editar nome e pessoas no mesmo horário mantém a mesa e o telefone (contato nulo = mantém)',
  (test.rv_save('Ana S. Lima', 2, '19:00', p_notes => '', p_id => 'rv_a')->>'table_label') = 'Mesa 1');
call test.su();
select test.ok('edição gravada: observação apagada, telefone e e-mail mantidos',
  (select customer_name = 'Ana S. Lima' and notes is null and customer_phone = '5541988887777' and customer_email = 'ana@exemplo.com'
     from public.table_reservations where id = test.get('rv_a')::uuid));
call test.login('rv.wai@t.local');
select test.ok('mudar para 12:00 em automático continua na Mesa 1 (preferida na edição)',
  (test.rv_save('Ana S. Lima', 2, '12:00', p_id => 'rv_a')->>'table_label') = 'Mesa 1');
select test.ok('19:00 libera a Mesa 1 depois da troca', test.rv_labels(test.rv_slot(test.rv_slots(2), '19:00')) = array['Mesa 1']);
select test.fails('trocar para mesa ocupada no horário', $$select test.rv_save('Bruno', 2, '19:00', 'rv_mesa3', p_id => 'rv_b')$$, '23P01');
select test.ok('aumentar pessoas além da mesa: automática troca para uma que comporte',
  (test.rv_save('Carla', 4, '21:00', p_id => 'rv_c')->>'table_label') = 'Mesa 2');
select test.ok('apagar o telefone com texto vazio desliga o cliente', (test.rv_save('Ana S. Lima', 2, '12:00', p_phone => '', p_id => 'rv_a')->>'id') = test.get('rv_a'));
call test.su();
select test.ok('telefone e vínculo apagados', (select customer_phone is null and customer_id is null from public.table_reservations where id = test.get('rv_a')::uuid));

-- 6. Cancelar, "não veio" e desfazer --------------------------------------------------------------
call test.login('rv.wai@t.local');
select test.fails('"não veio" antes do horário', format($$select public.set_reservation_status(%L, 'no_show')$$, test.get('rv_b')), '22023');
select test.ok('cancelar libera a mesa no horário', (public.set_reservation_status(test.get('rv_b')::uuid, 'cancelled')->>'status') = 'cancelled'
  and 'Mesa 2' = any(test.rv_labels(test.rv_slot(test.rv_slots(2), '19:00'))));
insert into test.ctx values ('rv_f', test.rv_save('Fabi', 4, '19:00', 'rv_mesa2')->>'id');
select test.fails('desfazer o cancelamento com a mesa já tomada: recusado', format($$select public.set_reservation_status(%L, 'booked')$$, test.get('rv_b')), '23P01');
select test.ok('cancelada pode ser cancelada de novo sem erro', (public.set_reservation_status(test.get('rv_b')::uuid, 'cancelled')->>'status') = 'cancelled');
select test.fails('cancelada não se edita', $$select test.rv_save('Bruno', 2, '19:00', p_id => 'rv_b')$$, '22023');
select test.fails('situação inválida', format($$select public.set_reservation_status(%L, 'seated')$$, test.get('rv_f')), '22023');
select test.ok('desfazer quando a mesa está livre volta a confirmada',
  (public.set_reservation_status(test.get('rv_f')::uuid, 'cancelled')->>'status') = 'cancelled'
  and (public.set_reservation_status(test.get('rv_f')::uuid, 'booked')->>'status') = 'booked');
select test.fails('Sentar muito antes do horário', format($$select public.seat_reservation(%L)$$, test.get('rv_f')), '22023');

-- 7. Sentar (vira comanda aberta) ------------------------------------------------------------------
call test.su();
insert into public.table_reservations(tenant_id, table_id, customer_name, customer_phone, guests, starts_at, ends_at, notes)
values (test.get('rv_T')::uuid, test.get('rv_mesa3')::uuid, 'Gabi Chegando', '5541988887777', 3, now() + interval '30 minutes', now() + interval '150 minutes', 'Cadeirinha'),
       (test.get('rv_T')::uuid, test.get('rv_mesa2')::uuid, 'Hugo', null, 2, now() + interval '40 minutes', now() + interval '160 minutes', null),
       (test.get('rv_T')::uuid, test.get('rv_mesa4')::uuid, 'Iara', null, 2, now() + interval '60 minutes', now() + interval '180 minutes', null),
       (test.get('rv_T')::uuid, test.get('rv_mesa1')::uuid, 'Jonas Atrasado', null, 2, now() - interval '20 minutes', now() + interval '100 minutes', null);
insert into test.ctx select 'rv_'||lower(split_part(customer_name, ' ', 1)), id::text from public.table_reservations
 where tenant_id = test.get('rv_T')::uuid and customer_name in ('Gabi Chegando', 'Hugo', 'Iara', 'Jonas Atrasado');
call test.login('rv.wai@t.local');
select test.ok('reserva próxima pode sentar; atrasada há 20 min aparece como atrasada',
  (select bool_and((test.rv_on(k)->>'can_seat')::boolean) from unnest(array['rv_gabi', 'rv_hugo', 'rv_iara', 'rv_jonas']) k)
  and (test.rv_on('rv_jonas')->>'late')::boolean
  and not (test.rv_on('rv_gabi')->>'late')::boolean);
insert into test.ctx values ('rv_gabi_s', public.seat_reservation(test.get('rv_gabi')::uuid)->>'session_id');
call test.su();
select test.ok('Sentar abre a comanda da mesa com nome, telefone, pessoas, observação e o garçom como responsável',
  (select ts.status = 'open' and ts.table_id = test.get('rv_mesa3')::uuid and ts.customer_name = 'Gabi Chegando' and ts.guests = 3
          and ts.notes = 'Cadeirinha' and ts.customer_id is not null
          and ts.responsible_id = (select id from public.tenant_users where user_id = test.uid('rv.wai@t.local') and tenant_id = ts.tenant_id)
     from public.table_sessions ts where ts.id = test.get('rv_gabi_s')::uuid));
select test.ok('reserva marcada como "sentou", ligada à comanda',
  (select status = 'seated' and session_id = test.get('rv_gabi_s')::uuid and seated_at is not null from public.table_reservations where id = test.get('rv_gabi')::uuid));
call test.login('rv.wai@t.local');
select test.ok('a comanda aparece no quadro e registra a abertura',
  (select t->'session'->>'id' from jsonb_array_elements(public.table_board(test.get('rv_T')::uuid)) t where t->>'label' = 'Mesa 3') = test.get('rv_gabi_s')
  and (public.table_session_detail(test.get('rv_gabi_s')::uuid)->'events'->0->>'kind') = 'opened');
select test.fails('sentar de novo', format($$select public.seat_reservation(%L)$$, test.get('rv_gabi')), '22023');
select test.fails('reserva que sentou não se cancela', format($$select public.set_reservation_status(%L, 'cancelled')$$, test.get('rv_gabi')), '22023');
-- Mesa 2 ocupada por uma comanda: Hugo não senta nela; Mesa 4 tem a reserva da Iara no horário.
select public.open_service(test.get('rv_T')::uuid, test.get('rv_mesa2')::uuid, 2);
select test.ok('quadro de reservas avisa mesa ocupada', (test.rv_on('rv_hugo')->>'table_busy')::boolean);
select test.fails('mesa ainda ocupada: não senta', format($$select public.seat_reservation(%L)$$, test.get('rv_hugo')), '23505');
select test.fails('outra mesa com reserva no horário: recusada', format($$select public.seat_reservation(%L, %L)$$, test.get('rv_hugo'), test.get('rv_mesa4')), '23P01');
select test.fails('mesa desativada: recusada', format($$select public.seat_reservation(%L, %L)$$, test.get('rv_hugo'), test.get('rv_mesa5')), '22023');
select test.fails('mesa de outra loja: não encontrada', format($$select public.seat_reservation(%L, %L)$$, test.get('rv_hugo'), test.get('rv_mesau')), 'P0002');
select public.set_reservation_status(test.get('rv_iara')::uuid, 'cancelled');
select test.ok('com a Iara cancelada, Hugo senta na Mesa 4 e a reserva passa para ela',
  (public.seat_reservation(test.get('rv_hugo')::uuid, test.get('rv_mesa4')::uuid)->>'label') = 'Mesa 4'
  and (test.rv_on('rv_hugo')->>'table_label') = 'Mesa 4'
  and (test.rv_on('rv_hugo')->>'status') = 'seated');
select test.ok('"não veio" depois do horário', (public.set_reservation_status(test.get('rv_jonas')::uuid, 'no_show')->>'status') = 'no_show'
  and not (test.rv_on('rv_jonas')->>'can_seat')::boolean);

-- 8. Fuso, faixa que passa da meia-noite e loja fechada no dia ----------------------------------
call test.su();
update public.tenants set timezone = 'Asia/Tokyo' where id = test.get('rv_T')::uuid;
call test.login('rv.wai@t.local');
select test.ok('trocar o fuso da loja muda o instante do horário (19:00 em Tóquio)',
  (test.rv_slot(test.rv_slots(2, 'rv_limit'), '19:00')->>'starts_at')::timestamptz = (test.get('rv_limit')::date + time '19:00') at time zone 'Asia/Tokyo');
call test.su();
update public.tenants set timezone = 'America/Sao_Paulo' where id = test.get('rv_T')::uuid;
update public.tenant_settings set opening_hours = jsonb_build_object(
  (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from test.get('rv_limit')::date)::int + 1], '[["18:00","02:00"]]'::jsonb)
 where tenant_id = test.get('rv_T')::uuid;
call test.login('rv.wai@t.local');
select test.ok('faixa 18:00–02:00: de 18:00 a 01:30, com a madrugada no dia seguinte',
  (select array_agg(s->>'time' order by ord) from jsonb_array_elements(test.rv_slots(2, 'rv_limit')->'slots') with ordinality x(s, ord))
    = array['18:00','18:30','19:00','19:30','20:00','20:30','21:00','21:30','22:00','22:30','23:00','23:30','00:00','00:30','01:00','01:30']
  and (test.rv_slot(test.rv_slots(2, 'rv_limit'), '01:30')->>'starts_at')::timestamptz = ((test.get('rv_limit')::date + 1) + time '01:30') at time zone 'America/Sao_Paulo');
select test.ok('reserva na madrugada aceita pelo dia escolhido', (test.rv_save('Notívago', 2, '01:30', p_date => 'rv_limit')->>'table_label') = 'Mesa 1');
select test.ok('dia sem horário de funcionamento: motivo loja fechada',
  test.rv_slots(2, 'rv_D')->>'reason' = 'closed' and jsonb_array_length(test.rv_slots(2, 'rv_D')->'slots') = 0);
select test.fails('dia fechado não aceita reserva', $$select test.rv_save('Fabi', 2, '19:00', p_date => 'rv_D')$$, '22023');
call test.su();
update public.tenant_settings set opening_hours = '{}'::jsonb where tenant_id = test.get('rv_T')::uuid;
call test.login('rv.wai@t.local');
select test.ok('loja sem horários cadastrados: 11:00 às 23:00 (último horário 22:30)',
  (test.rv_slots(1, 'rv_limit')->'slots'->0->>'time') = '11:00'
  and (select max(s->>'time') from jsonb_array_elements(test.rv_slots(1, 'rv_limit')->'slots') s where s->>'time' >= '11:00') = '22:30');

-- 9. Configuração ----------------------------------------------------------------------------------
select test.fails('garçom não configura reservas', format($$select public.save_reservation_settings(%L, 90, 15, 30)$$, test.get('rv_T')), '42501');
call test.login('rv.man@t.local');
select test.fails('intervalo inválido', format($$select public.save_reservation_settings(%L, 90, 20, 30)$$, test.get('rv_T')), '22023');
select test.fails('duração inválida', format($$select public.save_reservation_settings(%L, 10, 15, 30)$$, test.get('rv_T')), '22023');
select test.ok('gerente configura 90 min, de 15 em 15, até 30 dias',
  (public.save_reservation_settings(test.get('rv_T')::uuid, 90, 15, 30)->>'slot_min') = '15'
  and jsonb_array_length(test.rv_slots(1, 'rv_D')->'slots') = 48
  and (test.rv_slot(test.rv_slots(1, 'rv_D'), '11:15')->>'ends_at')::timestamptz = ((test.get('rv_D')::date + time '12:45') at time zone 'America/Sao_Paulo')
  and test.rv_slots(1, 'rv_limit')->>'reason' = 'out_of_range'
  and (test.rv_day()->'settings'->>'duration_min') = '90');

-- 10. Mesas com reserva não se apagam -------------------------------------------------------------
select test.fails('mesa com reserva não se apaga (desative)', format($$select public.delete_dining_table(%L)$$, test.get('rv_mesa1')), '22023');
call test.su();
insert into public.dining_tables(tenant_id, label, sort_order) values (test.get('rv_T')::uuid, 'Mesa Errada', 9);
insert into test.ctx select 'rv_errada', id::text from public.dining_tables where tenant_id = test.get('rv_T')::uuid and label = 'Mesa Errada';
call test.login('rv.man@t.local');
select test.ok('mesa sem histórico nem reserva continua podendo ser apagada',
  (public.delete_dining_table(test.get('rv_errada')::uuid)->>'deleted') = test.get('rv_errada'));

-- 11. Isolamento e visitante -----------------------------------------------------------------------
call test.login('rv.other@t.local');
select test.fails('outra loja não vê reservas alheias', format($$select public.reservations_day(%L)$$, test.get('rv_T')), '42501');
select test.fails('outra loja não vê horários alheios', format($$select public.reservation_slots(%L, %L, 2)$$, test.get('rv_T'), test.get('rv_D')), '42501');
select test.fails('outra loja não reserva na loja alheia', format($$select public.save_reservation(%L, 'X', 2, %L, '12:00')$$, test.get('rv_T'), test.get('rv_D')), '42501');
select test.fails('outra loja não cancela reserva alheia', format($$select public.set_reservation_status(%L, 'cancelled')$$, test.get('rv_f')), 'P0002');
select test.fails('outra loja não senta reserva alheia', format($$select public.seat_reservation(%L)$$, test.get('rv_f')), 'P0002');
select test.fails('outra loja não configura a loja alheia', format($$select public.save_reservation_settings(%L, 90, 15, 30)$$, test.get('rv_T')), '42501');
select test.ok('outra loja não lê reservas alheias direto', (select count(*) from public.table_reservations) = 0);
select test.ok('BASIC também reserva (mesas em todos os planos)',
  (public.save_reservation(test.get('rv_U')::uuid, 'Cliente Basic', 2, test.get('rv_D')::date, '12:00')->>'table_label') = 'Mesa U');
call test.anon();
select test.fails('visitante não vê horários', format($$select public.reservation_slots(%L, %L, 2)$$, test.get('rv_T'), test.get('rv_D')), '42501');
select test.fails('visitante não reserva', format($$select public.save_reservation(%L, 'X', 2, %L, '12:00')$$, test.get('rv_T'), test.get('rv_D')), '42501');
select test.fails('visitante não lê a tabela', $$select count(*) from public.table_reservations$$, '42501');
call test.su();
select test.ok('papel Garçom continua sem financeiro, clientes ou pedidos',
  (select array_agg(rp.permission_key order by rp.permission_key) from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.tenant_id = test.get('rv_T')::uuid and r.key = 'waiter') = array['tables.create', 'tables.view']);
select test.ok('outras lojas intactas (mesas, comandas, clientes, configurações e permissões)', test.rv_fp() = test.get('rv_fp0'));

select count(*) from test.results;
