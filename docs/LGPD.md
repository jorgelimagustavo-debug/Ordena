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
- Sem analytics, rastreadores ou cookies; sessão no `localStorage`; nenhum `console.log` no frontend; chaves administrativas só nas Edge Functions.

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
- **Automações (n8n), antes de ligar a ponte** (`docs/N8N.md`): citar o n8n (e onde ele roda) como operador na Política de Privacidade. A ponte envia só ids internos, slug da loja, tipo de entrega, forma de pagamento, contagem de itens, status, papel e datas: nenhum dado de cliente, de funcionário, valor ou token.
