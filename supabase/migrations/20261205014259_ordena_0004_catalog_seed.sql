-- =============================================================================
-- ORDENA — Migration 0004: Catálogo de recursos, permissões e planos INICIAIS.
-- Tudo aqui é DADO editável pelo painel MASTER (nenhum plano fixo no código).
-- =============================================================================

insert into public.feature_catalog(key, kind, name, description, module, sort_order) values
 ('digital_menu',         'feature','Cardápio digital','Loja pública com cardápio online','vitrine',10),
 ('whatsapp_orders',      'feature','Pedidos via WhatsApp','Pedido gravado e enviado por link do WhatsApp','vitrine',20),
 ('product_management',   'feature','Gestão de produtos','Produtos, categorias e adicionais','cardapio',30),
 ('order_management',     'feature','Gestão de pedidos','Painel de pedidos, cozinha e status em tempo real','pedidos',40),
 ('customer_management',  'feature','Gestão de clientes','Cadastro de clientes e endereços','clientes',50),
 ('crm',                  'feature','CRM avançado','Segmentação, histórico de relacionamento e fidelização','clientes',60),
 ('delivery_management',  'feature','Gestão de entregas','Entregadores, atribuição e painel do entregador','entregas',70),
 ('financial_management', 'feature','Gestão financeira','Receitas, despesas e resultado','financeiro',80),
 ('advanced_reports',     'feature','Relatórios avançados','Relatórios por período, produto, categoria e pagamento','relatorios',90),
 ('coupons',              'feature','Cupons','Cupons de desconto na loja','marketing',100),
 ('promotions',           'feature','Promoções','Descontos programados por produto ou categoria','marketing',110),
 ('combos',               'feature','Combos','Combos de produtos com preço próprio','cardapio',120),
 ('employee_management',  'feature','Gestão de funcionários','Logins individuais para a equipe','equipe',130),
 ('custom_permissions',   'feature','Permissões personalizadas','Papéis e permissões sob medida','equipe',140),
 ('advanced_analytics',   'feature','Análises avançadas','Indicadores de recorrência, horários de pico e coortes','relatorios',150),
 ('inventory_management', 'feature','Controle de estoque','Estoque por produto com baixa automática','cardapio',160),
 ('max_products',         'limit','Produtos','Quantidade máxima de produtos cadastrados','limites',500),
 ('max_categories',       'limit','Categorias','Quantidade máxima de categorias','limites',510),
 ('max_employees',        'limit','Funcionários','Quantidade máxima de funcionários (além do proprietário)','limites',520),
 ('max_couriers',         'limit','Entregadores','Quantidade máxima de entregadores ativos','limites',530);

insert into public.permissions(key, module, action, feature_key, description, sort_order) values
 ('dashboard.view','dashboard','view',null,'Ver painel inicial',10),
 ('orders.view','pedidos','view','order_management','Ver pedidos e dados do cliente no pedido',20),
 ('orders.create','pedidos','create','order_management','Lançar pedidos manuais',21),
 ('orders.edit','pedidos','edit','order_management','Avançar status do pedido',22),
 ('orders.confirm','pedidos','confirm','order_management','Confirmar pedidos e pagamentos',23),
 ('orders.cancel','pedidos','cancel','order_management','Cancelar pedidos',24),
 ('kitchen.view','cozinha','view','order_management','Ver fila de produção',30),
 ('kitchen.update','cozinha','update','order_management','Atualizar status de produção',31),
 ('products.view','cardapio','view','product_management','Ver produtos e categorias',40),
 ('products.create','cardapio','create','product_management','Cadastrar produtos e categorias',41),
 ('products.edit','cardapio','edit','product_management','Editar produtos e categorias',42),
 ('products.delete','cardapio','delete','product_management','Excluir produtos e categorias',43),
 ('combos.manage','cardapio','manage','combos','Administrar combos',44),
 ('promotions.manage','marketing','manage','promotions','Administrar promoções',45),
 ('coupons.view','marketing','view','coupons','Ver cupons',46),
 ('coupons.manage','marketing','manage','coupons','Administrar cupons',47),
 ('inventory.view','estoque','view','inventory_management','Ver estoque',48),
 ('inventory.manage','estoque','manage','inventory_management','Movimentar estoque',49),
 ('customers.view','clientes','view','customer_management','Ver clientes',50),
 ('customers.create','clientes','create','customer_management','Cadastrar clientes',51),
 ('customers.edit','clientes','edit','customer_management','Editar clientes',52),
 ('customers.delete','clientes','delete','customer_management','Excluir clientes (LGPD)',53),
 ('crm.view','crm','view','crm','Ver CRM e segmentação',60),
 ('crm.edit','crm','edit','crm','Registrar interações de relacionamento',61),
 ('deliveries.view','entregas','view','delivery_management','Ver entregas',70),
 ('deliveries.manage','entregas','manage','delivery_management','Atribuir entregas',71),
 ('deliveries.update_own','entregas','update_own','delivery_management','Atualizar as próprias entregas (entregador)',72),
 ('couriers.manage','entregas','manage','delivery_management','Administrar entregadores',73),
 ('financial.view','financeiro','view','financial_management','Ver financeiro',80),
 ('financial.create','financeiro','create','financial_management','Lançar receitas/despesas',81),
 ('financial.edit','financeiro','edit','financial_management','Editar lançamentos',82),
 ('financial.confirm','financeiro','confirm','financial_management','Confirmar recebimentos/pagamentos',83),
 ('financial.delete','financeiro','delete','financial_management','Excluir lançamentos',84),
 ('reports.view','relatorios','view',null,'Ver relatórios básicos de vendas',90),
 ('reports_advanced.view','relatorios','view','advanced_reports','Ver relatórios avançados',91),
 ('analytics.view','relatorios','view','advanced_analytics','Ver análises avançadas',92),
 ('employees.view','equipe','view','employee_management','Ver funcionários',100),
 ('employees.manage','equipe','manage','employee_management','Adicionar, alterar e revogar funcionários',101),
 ('roles.manage','equipe','manage','custom_permissions','Criar papéis e editar permissões',102),
 ('settings.view','configuracoes','view',null,'Ver configurações',110),
 ('settings.edit','configuracoes','edit',null,'Editar configurações e identidade visual',111),
 ('subscription.view','assinatura','view',null,'Ver plano e assinatura',120),
 ('subscription.manage','assinatura','manage',null,'Contratar, alterar e cancelar plano',121);

-- Modelos padrão dos papéis (proprietário possui todas as permissões implicitamente)
insert into public.role_templates(base_role, permission_key)
select 'manager', key from public.permissions
 where key not in ('subscription.manage','roles.manage','employees.manage','financial.delete','customers.delete',
                   'deliveries.update_own');

insert into public.role_templates(base_role, permission_key) values
 ('attendant','dashboard.view'),('attendant','orders.view'),('attendant','orders.create'),
 ('attendant','orders.edit'),('attendant','orders.confirm'),('attendant','kitchen.view'),
 ('attendant','products.view'),('attendant','customers.view'),('attendant','customers.create'),
 ('attendant','customers.edit'),('attendant','deliveries.view'),('attendant','deliveries.manage'),
 ('attendant','coupons.view'),
 ('kitchen','kitchen.view'),('kitchen','kitchen.update'),
 ('courier','deliveries.update_own');

-- ---------------------------------------------------------------------------
-- Planos de demonstração (editáveis pelo MASTER). Criados como versão 1 publicada.
-- ---------------------------------------------------------------------------
do $$
declare
  v_plan uuid; v_ver uuid;
  r record;
begin
  for r in select * from (values
    ('basic','BASIC','Para começar a vender online com cardápio digital e pedidos pelo WhatsApp.',null,10, 79.90, 815.00, 14),
    ('pro','PRO','Para operações em crescimento: CRM, cupons, promoções e relatórios avançados.','Mais popular',20,149.90,1529.00,14),
    ('master','MASTER','Operação completa e ilimitada, com análises avançadas e estoque.',null,30,249.90,2549.00,14)
  ) as t(code,name,descr,highlight,sort,pm,py,trial)
  loop
    insert into public.plans(code,name,description,highlight,sort_order)
    values (r.code,r.name,r.descr,r.highlight,r.sort) returning id into v_plan;
    insert into public.plan_versions(plan_id,version,status,price_monthly,price_yearly,yearly_discount_pct,trial_days,notes)
    values (v_plan,1,'draft',r.pm,r.py,15,r.trial,'Versão inicial de demonstração') returning id into v_ver;

    insert into public.plan_entitlements(plan_version_id, feature_key, enabled, limit_value, config)
    select v_ver, f.key,
      case r.code
        when 'basic' then f.key in ('digital_menu','whatsapp_orders','product_management','order_management',
                                    'customer_management','delivery_management','financial_management',
                                    'employee_management','max_products','max_categories','max_employees','max_couriers')
        when 'pro' then f.key not in ('advanced_analytics','inventory_management')
        else true end,
      case r.code
        when 'basic' then case f.key when 'max_products' then 80 when 'max_categories' then 15
                                     when 'max_employees' then 2 when 'max_couriers' then 2 end
        when 'pro' then case f.key when 'max_products' then 300 when 'max_categories' then 50
                                   when 'max_employees' then 10 when 'max_couriers' then 10 end
        else null end,
      case when f.key = 'financial_management' then
             jsonb_build_object('level', case r.code when 'basic' then 'basic' else 'full' end)
           else '{}'::jsonb end
    from public.feature_catalog f;

    update public.plan_versions set status = 'published', published_at = now() where id = v_ver;
    update public.plans set current_version_id = v_ver where id = v_plan;
  end loop;
end $$;
