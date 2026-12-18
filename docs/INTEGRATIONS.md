# Integrações

| Integração | Estado | Validação real |
|---|---|---|
| Supabase (DB/Auth/Storage/Realtime) | Código pronto | **Não** aplicado em projeto remoto (aguarda decisão) |
| Mercado Pago | Checkout + webhook prontos, sandbox por padrão | **Não** validado (faltam credenciais de teste) |
| WhatsApp | Link `wa.me` com mensagem pronta (v1) | Funciona sem credenciais; não há envio automático |
| Vercel | `vercel.json` pronto | **Não** implantado |

## Mercado Pago
Fluxo:
1. Estabelecimento pede mudança de plano/renovação → RPC cria `billing_checkouts` (pendente, valor calculado no banco).
2. Frontend chama a Edge Function `billing-checkout` → cria preferência (`external_reference` = id da cobrança) e devolve a URL.
3. Mercado Pago chama `mercadopago-webhook` → valida `x-signature`, consulta `/v1/payments/{id}`, registra o evento e chama
   `service_apply_checkout`. Só então os recursos são liberados.

Segredos (Edge Functions):
| Nome | Valor |
|---|---|
| `MP_ENV` | `sandbox` (padrão) ou `production` |
| `MP_ACCESS_TOKEN` | Access token **de teste** da aplicação no Mercado Pago |
| `MP_WEBHOOK_SECRET` | Assinatura secreta do webhook (painel do Mercado Pago → Webhooks) |
| `MP_ALLOW_NON_TEST_TOKEN` | `1` somente se a conta de teste usar token `APP_USR-` |
| `APP_URL` | URL pública do app (produção: `https://ordenaapp.com.br`) |
| `APP_ORIGINS` | Origens permitidas no CORS, separadas por vírgula |

URL do webhook: `https://<projeto>.supabase.co/functions/v1/mercadopago-webhook` (evento: Pagamentos).

### Roteiro de validação no sandbox
1. Criar estabelecimento **real** (não de teste) com uma conta comum.
2. Pedir upgrade; pagar com cartão de teste aprovado → plano deve mudar só depois do webhook.
3. Repetir com cartão recusado → plano não muda; cobrança fica recusada.
4. Reenviar o mesmo webhook → `duplicate`, sem efeito duplo.
5. Conferir `payment_webhook_events` e o histórico da assinatura.

## WhatsApp
O pedido é gravado (`place_order`) **antes** de abrir o `wa.me`. O número vem das configurações da loja.
A abertura é registrada (`mark_whatsapp_opened`), não o envio — não fingimos envio automático.

## Despacho em Lote: mapas e avisos
- **Mapas:** só links para apps externos a partir do endereço digitado (hoje Google Maps; Waze e "Copiar endereço" planejados). Sem GPS, rastreamento, geocodificação ou cálculo de distância; nenhuma chave de API de mapas.
- **Avisos ao cliente:** o despacho muda o pedido para "Saiu para entrega" e a página de acompanhamento atualiza sozinha. O aviso pelo WhatsApp é manual (`wa.me`, botão "Avisar"); **nada é enviado automaticamente** e o envio não é simulado. Registro de aviso aberto e envio pela API oficial (`whatsapp_mode = cloud_api`, não validado) ficam para etapas futuras.

## CONNECT CRM e WhatsApp
- **Envio manual:** campanhas, recuperação e aniversariantes abrem o `wa.me` com o texto preenchido. O CRM registra "mensagem aberta no WhatsApp" na linha do tempo do cliente, não o envio nem o conteúdo da conversa.
- **Sem disparo em massa:** não há automação nem integração não oficial.
- **Preparado para a API oficial:** a campanha guarda público, mensagem e status. O envio pela WhatsApp Business Platform (templates aprovados, registro por destinatário) pode ser acrescentado sem refazer o módulo. Nada disso está ativo nem foi validado.
