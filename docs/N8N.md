# Ponte de automações (n8n)

Estado: código publicado no `main` em 18/12/2026 (commit `1abb992`), **desligado**: sem `VITE_N8N_BRIDGE` na Vercel, Edge Function `n8n-bridge` não implantada no Supabase e nenhuma URL ou segredo real do n8n configurado.

## Arquitetura (o que fica onde)

```
navegador (app ORDENA)                 Supabase (servidor)                         n8n
──────────────────────                 ───────────────────                         ───
signalBridge({tipo, referência}) ──►  Edge Function n8n-bridge                     
  · só sai com VITE_N8N_BRIDGE=on        · confere quem chamou                      
  · nunca em teste/Storybook/robô       · relê o fato no banco                     
  · nunca em loja de teste               · monta o evento (lista fechada)          
  · sem await, sem erro na tela          · assina HMAC-SHA256  ───────── POST ──►  Webhook
                                         · prazo curto, sem repetir                 
```

| Onde | O quê | Arquivo |
|---|---|---|
| Navegador | Só um aviso com o tipo e uma referência interna (`public_token` do pedido, id do pedido ou id do vínculo). Nada de URL do n8n, segredo ou dados do pedido. | `src/lib/n8nBridge.ts`, `src/lib/n8nBridgeSend.ts` (carregado sob demanda) |
| Servidor | URL do n8n, segredo, montagem do evento, assinatura e envio. | `supabase/functions/n8n-bridge/index.ts`, `supabase/functions/_shared/n8n.ts` |

Por que o navegador não manda o evento pronto: qualquer pessoa poderia forjar o conteúdo. A função só aceita a referência e lê os valores no banco, com as mesmas verificações de acesso do app.

### Quando nenhuma chamada sai

- **No navegador** (`bridgeAllowed`): sem `VITE_N8N_BRIDGE=on` (o código de envio nem entra no bundle), em `mode test` (Vitest), no Storybook, com `navigator.webdriver` (Playwright e outros robôs) e em loja de teste (`is_test` ou slug começando com `qa-` ou `teste-`).
- **Na função**: sem `N8N_WEBHOOK_URL` e `N8N_WEBHOOK_SECRET` válidos, responde **204** sem ler o banco. Tipo fora da lista em `N8N_EVENTS`, referência desconhecida, chamador sem acesso, fato antigo, loja inativa ou de teste: **202** e nada é enviado. A resposta é sempre igual, para não revelar o motivo.

### Falhas

Tudo é "dispara e esquece". O app chama depois que o pedido ou o status já foi gravado, sem esperar resposta (prazo de 3 s no aviso). A função responde antes de falar com o n8n (`EdgeRuntime.waitUntil`). A entrega usa prazo de 2,5 s (`N8N_TIMEOUT_MS`, de 500 a 5000), `redirect: manual` e **não repete**. Erro, timeout ou resposta não 2xx viram só uma linha de log (`{"n8n":"timeout","type":"order.created"}`), sem conteúdo do evento.

## Como ligar (quando for decidido)

1. Criar no n8n um nó **Webhook** (POST) e gerar um segredo aleatório com 32 caracteres ou mais.
2. Cadastrar os segredos só na função (painel do Supabase → Edge Functions → Secrets, ou `supabase secrets set`): `N8N_WEBHOOK_URL` (https; sem usuário ou senha na URL) e `N8N_WEBHOOK_SECRET`. Opcionais: `N8N_EVENTS` (lista separada por vírgula) e `N8N_TIMEOUT_MS`.
3. Publicar a função: `supabase functions deploy n8n-bridge` (já vai com `verify_jwt = false`, definido em `supabase/config.toml`, porque a vitrine chama sem login; a função confere o chamador sozinha).
4. Cadastrar `VITE_N8N_BRIDGE=on` na Vercel (só em Production) e publicar o app.

Para desligar: remover `VITE_N8N_BRIDGE` (o app para de chamar) ou apagar `N8N_WEBHOOK_URL` (a função responde 204).

Nunca coloque a URL do n8n ou o segredo numa variável `VITE_`: tudo que começa com `VITE_` vai para o navegador.

## Contrato

Envelope, igual para os três eventos:

```json
{ "id": "order.created:<uuid>", "type": "order.created", "version": 1,
  "occurred_at": "2026-12-17T12:00:00.000Z", "data": { … } }
```

Cabeçalhos:

| Cabeçalho | Valor |
|---|---|
| `Content-Type` | `application/json` |
| `X-Ordena-Event` | tipo do evento |
| `X-Ordena-Delivery` | igual ao `id`; estável por fato. Use para descartar repetidos. |
| `X-Ordena-Signature` | `t=<segundos unix>,v1=<hex de HMAC-SHA256(segredo, "<t>.<corpo bruto>")>` |
| `User-Agent` | `ORDENA-Webhooks/1` |

### `order.created`: pedido criado na vitrine

```json
"data": {
  "tenant": { "id": "<uuid>", "slug": "minha-loja" },
  "order": { "id": "<uuid>", "fulfillment": "delivery", "payment_method": "pix",
             "items_count": 3, "created_at": "<ISO>" }
}
```

`fulfillment` é `delivery`, `pickup` ou `dine_in`. `items_count` é a soma das quantidades. Só pedidos com `source = storefront` criados há no máximo 15 min.

### `order.status_changed`: status avançado na fila

```json
"data": { "tenant": { "id": "…", "slug": "…" }, "order": { "id": "<uuid>" },
          "from": "pending", "to": "confirmed", "changed_at": "<ISO>" }
```

Emitido pela Fila de pedidos e pela Cozinha. A função usa a última linha de `order_status_history` gravada pela própria pessoa que chamou, há no máximo 5 min, num pedido que ela enxerga pela RLS. O `id` é `order.status_changed:<pedido>:<linha do histórico>`.

### `staff.access_created`: convite ou acesso da Equipe

```json
"data": { "tenant": { "id": "…", "slug": "…" }, "role": "kitchen",
          "kind": "invite", "created_at": "<ISO>" }
```

`kind` é `invite` (conta nova, convite ainda não aceito) ou `existing_account` (conta que já existia). Só vale se o vínculo foi criado pela pessoa que chamou, há no máximo 15 min, e ela tem `employees.manage`.

### Bloqueado por segurança (nunca sai)

Nome, telefone, e-mail e endereço de cliente; total, preços e itens do pedido; observações; `public_token` e link de acompanhamento; nome, e-mail e id da pessoa convidada; senha, link de convite, `#access_token` ou qualquer token. Lojas de teste também nunca saem. A lista de campos é fechada em `buildEvent`: campo novo exige mudança no código e no teste.

### Conferir a assinatura no n8n

No nó Webhook, ligue **Raw Body**. Em seguida, num nó **Code** (no n8n auto-hospedado, `NODE_FUNCTION_ALLOW_BUILTIN=crypto`):

```js
const crypto = require('crypto')
const secret = $env.ORDENA_WEBHOOK_SECRET          // o mesmo segredo da função
const item = $input.first()
const raw = Buffer.from(item.binary.data.data, 'base64').toString('utf8')
const sig = item.json.headers['x-ordena-signature'] || ''
const t = Number(/t=(\d+)/.exec(sig)?.[1]); const v1 = /v1=([0-9a-f]{64})/.exec(sig)?.[1] || ''
const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')
const fresh = Math.abs(Date.now() / 1000 - t) <= 300
if (!fresh || v1.length !== 64 || !crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected))) {
  throw new Error('assinatura inválida')
}
return [{ json: JSON.parse(raw) }]
```

Recuse o que não passar. Em seguida, descarte repetidos pelo `X-Ordena-Delivery`.

## Três primeiros fluxos recomendados

1. **Convite no WhatsApp.** `staff.access_created` com `kind = invite` → mensagem para o WhatsApp **da dona** (número guardado no n8n): "Convite de Cozinha criado em minha-loja. Envie o link pelo ORDENA". O link e os dados da pessoa convidada não saem do ORDENA; a dona continua mandando o convite pela tela da Equipe.
2. **Alerta de pedido parado.** `order.created` → guardar `order.id` (Data Store ou planilha) → esperar N minutos (ex.: 10) → se não chegou nenhum `order.status_changed` desse pedido, avisar a loja. Quando chegar o status, marcar como atendido.
3. **Resumo diário.** Guardar todos os eventos do dia e, num gatilho **Schedule** (ex.: 23h), mandar à dona: pedidos por tipo de entrega e forma de pagamento, itens, quantos foram confirmados ou entregues e acessos novos da Equipe. Valores em reais não vêm na ponte; para faturamento, use o Resumo do dia do próprio app.

## Limitações conhecidas

- Mudanças de status feitas por Mesas ("Rodada servida"), Despacho e Entregador ainda não emitem evento.
- Sem repetição nem fila: se o n8n estiver fora, o evento se perde (o pedido continua gravado normalmente).
- Sem limite de taxa próprio; as verificações de janela de tempo e de autoria impedem forjar eventos, mas não chamadas repetidas do mesmo fato (por isso o n8n deve deduplicar pelo `X-Ordena-Delivery`).
- Antes de ligar em produção: citar o n8n como operador na Política de Privacidade e em `docs/LGPD.md`.

## Testes

- `src/lib/n8n.test.ts`: lista fechada de campos por evento, ausência de dados sensíveis, recusa de valores inválidos, configuração (URL, segredo curto, http público, URL com senha, filtro, prazo), assinatura e verificação, modo desligado sem `fetch`, timeout mesmo com `fetch` que nunca responde, bloqueio em teste/Storybook/robô/loja de teste e corpo do aviso só com tipo e referência.
- Integração local (Supabase CLI + Deno + receptor falso): desligada (204, nada enviado), ligada (assinatura, campos e valores lidos do banco, recusas por loja de teste, chamador errado e referência inválida) e n8n lento (função responde 202 em ~0,5 s, pedido gravado).
