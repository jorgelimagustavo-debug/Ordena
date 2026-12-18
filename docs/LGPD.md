# Auditoria LGPD — ORDENA (08/12/2026)

Escopo: Vite + React + Supabase (projeto `rwxxbsijionspnocilat`, São Paulo), Edge Functions, Vercel.
Papéis: o ORDENA é **controlador** dos dados de lojistas e equipes, e **operador** dos dados dos clientes finais;
cada estabelecimento é o controlador dos dados de quem pede na sua loja.

## 1. Onde há dados pessoais

| Fluxo | Dados | Onde fica | Quem vê |
|---|---|---|---|
| Cadastro / login | nome, e-mail, senha (hash bcrypt) | `auth.users`, `profiles` | a própria pessoa; colegas com `employees.view`; admin da plataforma |
| Onboarding / configurações | nome da loja, endereço, telefone/WhatsApp, e-mail comercial, logo | `tenants`, `tenant_settings`, Storage | membros da loja; vitrine mostra endereço e cardápio, **não** o WhatsApp (só um booleano) |
| Equipe | nome, e-mail, cargo | `tenant_users`, `profiles` | quem tem `employees.view` |
| Vitrine / checkout | nome, WhatsApp, endereço, observações | `orders`, `customers`, `customer_addresses`; nome/WhatsApp também no `localStorage` do aparelho do cliente | equipe com `orders.view` / `customers.view`; cozinha vê só o primeiro nome; entregador só as próprias entregas |
| Acompanhamento `/pedido/:token` | número, situação, total, nome da loja | RPC `get_order_public` | quem tem o token (UUID aleatório); **sem** nome, telefone ou endereço |
| CRM | anotações, etiquetas, consentimento de marketing (padrão: não) | `customers`, `crm_*` | `customers.view` / `crm.*` |
| Assinatura | situação e valor do pagamento | `billing_*`, `payment_webhook_events` | MASTER |
| Auditoria | ator, ação, antes/depois | `audit_logs` | admin da plataforma e o proprietário da própria loja |

## 2. RLS — o que já estava seguro
- RLS ativo nas 42 tabelas públicas; `anon` só lê catálogo de planos (`feature_catalog`, `plans`, `plan_versions`, `plan_entitlements`).
- `anon` executa só 6 RPCs `SECURITY DEFINER` (vitrine, cotação, pedido, acompanhamento, wa.me aberto, slug livre), nenhuma devolve dados de clientes.
- Pedidos, clientes, endereços e CRM exigem a permissão correspondente **no mesmo estabelecimento**; testes de banco cobrem acesso entre lojas, entregador, cozinha, atendente e admin da plataforma (que não lê pedidos/clientes de lojas reais).
- `tenant_order_counters` sem política = negar tudo (intencional). Alertas de `SECURITY DEFINER` do advisor são por design: cada função chama `private.require_can`.
- Sem rastreadores de publicidade nem cookies; análise de uso (PostHog) e automações (n8n) existem no código, mas ficam **desligadas por padrão** (seção 5); sessão no `localStorage`; nenhum `console.log` no frontend; chaves administrativas só nas Edge Functions.

## 3. Ajustes aplicados
1. **Exclusão real a pedido do titular** — antes, excluir o cliente no CRM deixava nome/telefone/endereço nos pedidos.
   Nova RPC `erase_customer` (migration 0018): exige `customers.delete`, anonimiza pedidos (nome → “Cliente removido (LGPD)”,
   telefone, endereço e observações apagados, inclusive em entregas e histórico), apaga cadastro/endereços/interações e
   registra na auditoria **sem** dados pessoais. Valores e itens ficam (obrigações fiscais). 8 novas asserções no banco.
2. **Minimização no webhook do Mercado Pago** — antes gravava o pagamento inteiro (nome, e-mail, CPF e IP do pagador) e o
   logava em erro. Agora guarda só id, situação, valor, moeda, datas e meio de pagamento; logs sem objetos completos.
   Implantado (versão 12) e testado: 200 ignorado / 401 sem assinatura / 405.
3. **E-mail fora da URL** — as telas de login/cadastro/recuperação passavam `?email=` (fica em histórico, logs da Vercel e
   Referer). Agora vai pelo estado do roteador.
4. **Fonte sem Google Fonts** — o logo carregava a fonte do Google, expondo o IP de todo visitante. Agora é servida pelo
   próprio site (`@fontsource/plus-jakarta-sans`). Verificado: nenhuma requisição a terceiros nas páginas públicas.
5. **Telefone vazio** — pedidos anonimizados não mostram link `wa.me/`/`tel:` quebrado (Pedidos e Minhas entregas).
6. **Política de Privacidade (`/privacidade`) e Termos de Uso (`/termos`)** com links no rodapé do site, da vitrine e do
   acompanhamento, no aceite do cadastro e no checkout (“Ao registrar, você concorda…”), abrindo em nova aba para não
   perder a sacola. Explicam Supabase, Vercel, Resend, Mercado Pago e WhatsApp, e como pedir exclusão/correção.

## 4. Depende do proprietário
- **Identificação do controlador:** razão social, CNPJ e endereço não constam nos textos (não foram inventados). Incluir.
- **Encarregado (DPO):** hoje o canal é `suporte@ordenaapp.com.br`; nomear formalmente a pessoa.
- **Revisão jurídica** dos textos antes de considerá-los definitivos.
- **Retenção de `audit_logs`:** snapshots de lojas excluídas guardam e-mail/telefone comercial. Definir prazo (sugestão: 5 anos) — nada foi apagado.
- **Proteção contra senhas vazadas** (Supabase → Authentication → Attack Protection) está desligada; ativar.
- **SMTP:** a política cita a Resend; o envio ainda está no Titan com erro 535. Migrar para a Resend (ou ajustar o texto).
- **Consentimento de marketing no checkout** (caixa opcional, desmarcada) — recomendado; exige mudar `place_order`.
- Menor: `add_member` revela a gerentes se um e-mail já tem conta.
- **Antes de ligar PostHog ou n8n** (seção 5): confirmar o prazo de 12 meses proposto na política, a região do PostHog (EUA ou UE) e onde a instância do n8n roda; publicar a política atualizada antes de cadastrar as chaves.

## 5. Análise de uso (PostHog) e automações (n8n) — 18/12/2026

Política de Privacidade atualizada (seções 2, 3, 4, 5, 6 e 8 de `src/pages/public/Legal.tsx`) para permitir a ativação futura das duas integrações. **As duas continuam desligadas por padrão**; nenhuma chave está configurada.

### Ativação (opt-in da operação)
| Integração | Liga com | Sem isso |
|---|---|---|
| PostHog | `VITE_POSTHOG_KEY` (opcional `VITE_POSTHOG_HOST`) no build | o pacote nem é baixado; zero requisição |
| n8n | `VITE_N8N_BRIDGE=on` no build **e** segredos `N8N_WEBHOOK_URL`/`N8N_WEBHOOK_SECRET` na Edge Function `n8n-bridge` implantada | o app não chama nada; a função responde 204 sem ler o banco |

Nunca funcionam em testes unitários, Storybook ou navegador automatizado (`navigator.webdriver`). A ponte n8n também nunca dispara para lojas de teste (`is_test` ou slug `qa-`/`teste-`).

### PostHog — análise de uso do produto
- **Finalidade:** entender quais telas e funções são usadas para melhorar o produto. Sem publicidade e sem perfil comercial.
- **Base legal:** legítimo interesse (art. 7º, IX), com minimização, transparência e oposição (art. 18, § 2º): opção "Não rastrear" do navegador (`respect_dnt`), limpar os dados do site ou pedido por e-mail.
- **Minimização** (`src/lib/analytics.ts`, `src/lib/posthog-loader.ts`):
  - sem autocapture, gravação de sessão, mapas de calor, pesquisas, experimentos ou scripts extras; textos e atributos mascarados; `ip: false`; `save_referrer: false`;
  - rotas normalizadas (`normalizeRoute`): a loja vira `:loja`, o token do acompanhamento vira `:token`, ids viram `:id`; query e `#` caem; referência só com a origem;
  - perfil só para quem entra no painel, pelo id interno da conta (UUID), nunca e-mail ou nome; visitante da vitrine fica anônimo (`person_profiles: 'identified_only'`);
  - filtro final (`scrubEvent`, `before_send`) remove chaves com e-mail, telefone, WhatsApp, senha, hash, CPF/CNPJ, endereço, cliente, título, textos de elementos, UTMs e afins.
- **Lista fechada de propriedades** (`sanitizeProps`; qualquer outra chave é descartada; textos curtos, sem espaço e sem "@"): `route`, `area`, `kind`, `ok`, `result`, `role`, `tenant_id`, `fulfillment`, `payment_method`, `items`, `coupon`, `from`, `to`, `platform`, `memberships`.
- **Eventos:** `$pageview` (rota normalizada), `content_copied`, `team_member_added`, `order_created`, `order_status_changed`.
- **Armazenamento:** identificador aleatório no `localStorage` (sem cookies).
- **Operador e transferência:** PostHog, servidores nos EUA (padrão) ou na UE, conforme `VITE_POSTHOG_HOST`; art. 33 da LGPD.
- **Retenção proposta:** até 12 meses (configurar no projeto PostHog ao ativar).

### n8n — automações operacionais por webhook
- **Finalidade:** avisos operacionais à própria loja (pedido novo, pedido parado, convite da equipe, resumo diário). Detalhes em `docs/N8N.md`.
- **Base legal:** execução de contrato (art. 7º, V). O conteúdo não identifica clientes nem pessoas da equipe.
- **Segurança:** envio só pela Edge Function (servidor), nunca pelo navegador; o servidor confere quem chamou e relê o fato no banco; assinatura HMAC-SHA256 (`X-Ordena-Signature`); prazo curto, sem repetir; falha nunca impede o pedido; URL e segredo só como segredos da função.
- **Lista fechada de campos** (`buildEvent` em `supabase/functions/_shared/n8n.ts`, coberta por `src/lib/n8n.test.ts`):
  - envelope: `id`, `type`, `version`, `occurred_at`;
  - `order.created`: `tenant.id`, `tenant.slug`, `order.id`, `fulfillment`, `payment_method`, `items_count`, `created_at`;
  - `order.status_changed`: `tenant.id`, `tenant.slug`, `order.id`, `from`, `to`, `changed_at`;
  - `staff.access_created`: `tenant.id`, `tenant.slug`, `role`, `kind` (`invite`/`existing_account`), `created_at`.
- **Nunca sai:** nome, telefone, e-mail ou endereço de clientes ou da equipe; valores, itens e observações; senhas; links de convite; tokens (inclusive `#access_token`); `public_token`/código de acompanhamento; ids de pessoas.
- **Retenção:** o ORDENA não guarda o conteúdo enviado (log só com tipo e resultado); no destino, o mesmo limite de 12 meses.
- **Pendente ao ativar:** informar na política o local da instância do n8n, se for de um fornecedor.

