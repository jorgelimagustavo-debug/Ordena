# 01. Inventário de dados pessoais (ROPA simplificado)

Data: 24/12/2026 · Base: `main` (`debad29`) e banco de produção `rwxxbsijionspnocilat`, lido **só com consultas de leitura**.
NEXA Ondas 2 e 3 (WhatsApp com IA) estão no branch `feat/nexa-wave-3`, **fora de produção**; aparecem marcadas como "futuro".
Este é um registro de operações (art. 37 da LGPD) em versão inicial, **não** um parecer de conformidade.

## Titulares
| Titular | Quem é |
|---|---|
| **Lojista** | Dono(a) que cria a conta e contrata o ORDENA |
| **Equipe** | Gerente, atendente, cozinha, garçom e entregador convidados pela loja |
| **Cliente final** | Quem faz pedido, reserva ou comanda numa loja |
| **Recebedor de pagamento** | Pessoa cadastrada no Contas a pagar (ex.: funcionário que recebe salário) |
| **Visitante** | Quem só navega no site ou na vitrine |

## Dados por fluxo
| # | Fluxo | Titular | Dados | Onde fica | Finalidade | Base legal (proposta) | Papel do ORDENA | Retenção (atual → proposta) |
|---|---|---|---|---|---|---|---|---|
| 1 | Cadastro e login | Lojista, equipe | nome, e-mail, senha (hash), telefone opcional | `auth.users`, `profiles` | criar conta e autenticar | execução de contrato (art. 7º, V) | **Controlador** | enquanto a conta existir → definir prazo após encerramento |
| 2 | Dados da loja | Lojista | razão social, documento (CPF/CNPJ), e-mail, telefone, WhatsApp, endereço | `tenants`, `tenant_settings` | operar a loja, faturar | contrato; obrigação legal (fiscal) | **Controlador** | enquanto ativa → 5 anos após encerramento (sugestão fiscal, **confirmar com contador**) |
| 3 | Equipe e permissões | Equipe | nome, e-mail, cargo | `tenant_users`, `profiles`, `private.staff_invites` | controle de acesso | contrato | Controlador (conta) / Operador (gestão da equipe da loja) | enquanto vinculado |
| 4 | Entregadores | Equipe | nome, telefone | `couriers` | despacho | contrato (da loja) | **Operador** | enquanto cadastrado |
| 5 | Pedido na vitrine | Cliente final | nome, WhatsApp, endereço, observações, itens, forma de pagamento | `orders`, `order_items`, `deliveries`, `customers`, `customer_addresses`; nome e WhatsApp também no `localStorage` do aparelho | preparar e entregar o pedido | contrato do cliente com a loja (a loja decide) | **Operador** | indefinida → a loja define; anonimização via `erase_customer` |
| 6 | CRM e pontos | Cliente final | anotações, etiquetas, aniversário, e-mail, consentimento de marketing, saldo de pontos | `customers`, `crm_*`, `customer_interactions`, `loyalty_ledger` | relacionamento da loja | consentimento (marketing) / legítimo interesse da loja | **Operador** | indefinida → a loja define |
| 7 | Reservas e comandas | Cliente final | nome, telefone, e-mail (reserva), observações | `table_reservations`, `table_sessions` | atendimento em mesa | contrato (da loja) | **Operador** | indefinida → definir |
| 8 | Contas a pagar | Recebedor | nome, observações (sem CPF nem banco) | `payroll_payees`, `payables` | gestão financeira da loja | obrigação/contrato da loja | **Operador** | indefinida |
| 9 | Assinatura ORDENA e NEXA | Lojista | plano, valor, status, id do pagamento (**sem** cartão, CPF ou e-mail do pagador) | `billing_checkouts`, `subscriptions`, `payment_webhook_*`, `nexa_checkouts` | cobrar o serviço | contrato; obrigação legal | **Controlador** | 5 anos (sugestão fiscal, **confirmar**) |
| 10 | Importação de cardápio com IA | Lojista | arquivo do cardápio (PDF/foto); em geral **sem** dado pessoal | bucket privado `tenant-imports`, `menu_imports` | ler o cardápio | contrato | Controlador | arquivo apagado após a importação (`file_deleted_at`) |
| 11 | Auditoria | Lojista, equipe | autor, ação, antes/depois (pode conter e-mail/telefone comercial) | `audit_logs`, `nexa_audit_log` | segurança | legítimo interesse; Marco Civil | Controlador | **sem prazo** → sugestão 5 anos (decisão sua) |
| 12 | Registros de acesso | Todos | IP, data, hora, agente | logs da Vercel e do Supabase | segurança; Marco Civil (art. 15: 6 meses) | obrigação legal | Controlador | conforme cada fornecedor → conferir no painel |
| 13 | Acompanhamento do pedido | Cliente final | número, status, total, loja (**sem** nome, telefone ou endereço) | RPC `get_order_public` | informar o cliente | contrato | Operador | junto do pedido |
| 14 | Análise de uso (PostHog) | Lojista, visitante | id aleatório, rota normalizada, eventos com lista fechada | PostHog (EUA/UE) | melhorar o produto | legítimo interesse | Controlador | **desligado**; 12 meses proposto |
| 15 | Automações (n8n) | — | ids e tipos de evento, sem dados pessoais | instância n8n | avisos à loja | contrato | — | **desligado** |
| 16 | Aceite de documentos (novo, este branch) | Lojista, equipe | id da conta, documento, versão, data, contexto | `legal_acceptances` | provar o aceite | contrato; exercício de direitos (art. 7º, VI) | Controlador | enquanto a conta existir + prazo prescricional (**validar**) |
| 17 | **Futuro:** NEXA WhatsApp com IA | Cliente final | telefone, nome do perfil, texto das mensagens, mídia, rascunho de pedido | `nexa_conversations`, `nexa_messages`, bucket `nexa-media` (branch) | atendimento automatizado da loja | contrato (cliente iniciou a conversa) / consentimento para ativo | **Operador** | **sem expurgo implementado** → 90 dias proposto no próprio plano do NEXA |

## O que **não** é coletado
CPF de cliente final, número de cartão, dados bancários de recebedores, geolocalização, biometria, dados de saúde, cookies de
publicidade. O webhook do Mercado Pago descarta nome, e-mail, CPF e IP do pagador antes de gravar.

## Dados sensíveis e de crianças
Nenhum campo é desenhado para dados sensíveis (art. 5º, II). **Risco residual:** campos livres (observações do pedido,
anotações do CRM, mensagens do NEXA) podem receber, por iniciativa de quem digita, dados como alergias (saúde). Orientar a loja
nos Termos e evitar campos livres em relatórios exportados. O serviço não é direcionado a crianças.
