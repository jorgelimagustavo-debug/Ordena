# Pagamentos e cobrança recorrente: revisão

## 1. Como funciona hoje (código no `main`)
- **Mercado Pago Checkout Pro** (`/checkout/preferences`): cada cobrança é um **pagamento avulso**. **Não existe cobrança recorrente automática** (assinatura ou *preapproval*) nem cartão salvo.
- `billing-checkout` cria a preferência com uma chave de idempotência (id da cobrança), `external_reference` e `notification_url`. Os metadados levam só os ids da cobrança e da loja, **sem dado pessoal**.
- `mercadopago-webhook` confere a assinatura `x-signature` e consulta o pagamento na API do Mercado Pago (não confia no corpo do aviso). Também trata aprovação, recusa, cancelamento, **estorno** e **chargeback**, que revogam a assinatura.
- **Proteção de ambiente:** em sandbox, `assertSandboxAccount` impede cobrança numa conta real, e pagamento de produção é recusado. Hoje o ambiente é **sandbox**.
- NEXA (`nexa-billing-checkout` e `nexa-billing-webhook`) segue o mesmo modelo.
- O ORDENA **não recebe** número de cartão, CPF nem e-mail do pagador.

## 2. Regras de assinatura (motor de planos)
Teste de 3 dias, sem cobrança automática no fim. Vencimento → `past_due`, com 5 dias de tolerância → `suspended`, **sem apagar dados**. O cancelamento vale no fim do período. O upgrade é cobrado na hora com crédito proporcional. O downgrade vale na renovação.

## 3. O que falta antes de cobrar de verdade
| Item | Tipo |
|---|---|
| Conta Mercado Pago **em nome da pessoa jurídica** (ou do titular) e credenciais de produção | decisão empresarial e cadastro |
| Trocar `MP_ENV` para produção | **só com a sua autorização expressa** |
| **Nota fiscal de serviço** para cada pagamento (município, regime e código de serviço) | **confirmação contábil** |
| Recibo ou comprovante por e-mail ao lojista (hoje fica só no painel) | implementação |
| **Arrependimento (7 dias):** fluxo de devolução pelo Mercado Pago (hoje manual, no painel do MP) | decisão empresarial e validação jurídica |
| Regra de cancelamento do **plano anual** | decisão empresarial |
| Página de preços com valor final, ciclo e regras de renovação visíveis antes do pagamento | revisar a home e a tela de assinatura |
| Se adotar a renovação automática (*preapproval*): consentimento explícito, aviso antes de cada renovação e cancelamento com um clique | futuro, com um novo aceite do contrato |

## 4. Riscos
- **Renovação manual** reduz o risco jurídico (nenhuma cobrança sem ação do lojista), mas aumenta a inadimplência. É uma decisão comercial.
- Os preços dos planos (R$ 79,90, R$ 149,90 e R$ 249,90 por mês) vêm do banco e são editáveis. Confirme que são os definitivos antes do lançamento.
