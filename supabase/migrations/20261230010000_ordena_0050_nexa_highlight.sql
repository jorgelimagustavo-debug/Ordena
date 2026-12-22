-- =============================================================================
-- ORDENA 0050 — NEXA: Destaque Estratégico (card no menu lateral e banner no Início), controlado pela GESTÃO NEXA.
-- Só vitrine de comunicação: não abre contratação (accepting_new continua como está), não cobra, não libera recurso.
-- Desligado por padrão: nada aparece nas lojas até a GESTÃO NEXA ligar. Aditiva; sem tocar no plano principal.
-- =============================================================================
alter table public.nexa_settings
  add column if not exists highlight_sidebar boolean not null default false,
  add column if not exists highlight_dashboard boolean not null default false,
  add column if not exists highlight_stage text not null default 'development';
do $$ begin
  alter table public.nexa_settings add constraint nexa_settings_highlight_stage_chk check (highlight_stage in ('development', 'coming_soon'));
exception when duplicate_object then null; end $$;
comment on column public.nexa_settings.highlight_sidebar is 'NEXA: mostra o card de destaque no menu lateral das lojas sem NEXA.';
comment on column public.nexa_settings.highlight_dashboard is 'NEXA: mostra o banner de destaque no Início das lojas sem NEXA.';
comment on column public.nexa_settings.highlight_stage is 'NEXA: selo do destaque (development = EM DESENVOLVIMENTO, coming_soon = EM BREVE).';

-- O que a loja vê. Só quem pode ver o NEXA na loja (nexa.view, nunca Garçom/Cozinha/Entregador) e só se a loja não
-- tem NEXA vigente (quem já assina usa o próprio item do menu). Sem dados de cobrança, preço ou de outras lojas.
create or replace function public.nexa_highlight(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_st public.nexa_settings; v_s public.nexa_subscriptions; v_state text;
begin
  if p_tenant is null or not private.nexa_can(p_tenant, 'nexa.view') then
    return jsonb_build_object('sidebar', false, 'dashboard', false);
  end if;
  select * into v_st from public.nexa_settings where id;
  select * into v_s from public.nexa_subscriptions where tenant_id = p_tenant and is_current;
  v_state := private.nexa_state(v_s);
  if v_state not in ('not_contracted', 'canceled') then
    return jsonb_build_object('sidebar', false, 'dashboard', false, 'state', v_state);
  end if;
  return jsonb_build_object('sidebar', coalesce(v_st.highlight_sidebar, false), 'dashboard', coalesce(v_st.highlight_dashboard, false),
                            'stage', coalesce(v_st.highlight_stage, 'development'), 'state', v_state,
                            'accepting_new', coalesce(v_st.accepting_new, false));
end $$;

-- Controle da GESTÃO NEXA (somente administradores do NEXA), auditado. Não mexe em accepting_new nem em regras.
create or replace function public.nexa_admin_set_highlight(p_sidebar boolean, p_dashboard boolean, p_stage text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_before public.nexa_settings;
begin
  perform private.require_nexa_admin();
  if p_sidebar is null or p_dashboard is null or p_stage is null or p_stage not in ('development', 'coming_soon') then
    raise exception 'Destaque inválido' using errcode = '22023';
  end if;
  select * into v_before from public.nexa_settings where id for update;
  update public.nexa_settings set highlight_sidebar = p_sidebar, highlight_dashboard = p_dashboard, highlight_stage = p_stage,
         updated_by = auth.uid() where id;
  perform private.nexa_audit(null, 'highlight_updated', 'nexa_settings', 'global',
    jsonb_build_object('before', jsonb_build_object('sidebar', v_before.highlight_sidebar, 'dashboard', v_before.highlight_dashboard, 'stage', v_before.highlight_stage),
                       'after', jsonb_build_object('sidebar', p_sidebar, 'dashboard', p_dashboard, 'stage', p_stage)));
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.nexa_highlight(uuid), public.nexa_admin_set_highlight(boolean, boolean, text) from public, anon;
grant execute on function public.nexa_highlight(uuid), public.nexa_admin_set_highlight(boolean, boolean, text) to authenticated, service_role;
