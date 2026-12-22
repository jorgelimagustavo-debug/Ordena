# ORDENA AUTOPILOT® — IA generativa e agentes

> Situação: **planejamento aprovado; nada implementado.** Convenção: **[EXISTE]** / **[PARCIAL]** / **[CRIAR]**.

## 1. Papel da IA no AUTOPILOT

O AUTOPILOT funciona **inteiro sem IA generativa**. Os "agentes" das primeiras ondas são **conjuntos de detectores
determinísticos por módulo** (Cozinha, Despacho, Estoque, Comercial, Financeiro, Equipe). A IA generativa entra a partir
da Onda 3 só para:

| Uso | Entrada | Saída | Onda |
|---|---|---|---|
| Explicar um sinal em linguagem natural | sinal + evidência numérica | 1–3 frases | 3 |
| Resumo do dia / da semana | números já calculados pelo motor | texto curto com destaques | 3 |
| Síntese comercial | horários, produtos, ticket (agregados) | recomendações em texto | 4 |
| Rascunho de campanha/promoção | público e objetivo escolhidos pelo dono | texto do rascunho no CONNECT CRM | 4 |

**A IA nunca executa ações, nunca escolhe ações livremente e não tem ferramenta de escrita.** No máximo ordena/explica
ações que o motor de regras já propôs.

## 2. Por que não multiagente com LLM na v1

- Custo multiplicado por loja num produto **gratuito nos três planos**.
- Mais pontos de falha e de alucinação sem ganho para sinais que são regras simples.
- Os módulos já são "agentes especializados" — determinísticos, testáveis e baratos. Um **orquestrador** só é necessário
  para a narrativa (juntar sinais de vários módulos num resumo), e ele é uma chamada única com dados já agregados.
- Reavaliar agentes com ferramentas (somente leitura) na Onda 4, com métricas de utilidade dos sinais em mãos.

## 3. Reaproveitamento do NEXA

| Peça [EXISTE no branch `feat/nexa-wave-3`] | Uso no AUTOPILOT |
|---|---|
| `supabase/functions/_shared/nexa-ai-core.ts` — núcleo independente de provedor (`ChatAdapter`), ferramentas fechadas, saneamento de argumentos, bloqueios contra afirmações sem base | mesmo padrão de adaptador e de guarda de saída |
| `supabase/functions/_shared/nexa-ai-gemini.ts` — adaptador Gemini com a chave só no servidor | provedor inicial |
| `public.nexa_ai_usage` — tokens, custo estimado, mês | registrar consumo (tabela própria ou coluna de produto) |
| Teto mensal da importação de cardápio (migration 0026: `monthly_cap_usd`, reserva antes da chamada, bloqueio por orçamento) [EXISTE em produção] | modelo de cota por loja + teto global |
| Testes com modelo falso (`src/lib/nexaWave2.test.ts`, `nexaWave3.test.ts`) | mesmo estilo de teste |

Separação: o AUTOPILOT não usa as tabelas de conversa do NEXA nem a franquia comercial do NEXA; consumo e cota são
contados à parte (`product = 'autopilot'`).

## 4. Provedor e modelo

- **Inicial:** Gemini (já integrado; chave `GEMINI_API_KEY` só nas Edge Functions). Modelo de menor custo para textos curtos.
- **Critérios para trocar:** custo por 1 mil resumos, latência, qualidade em PT-BR, termos de tratamento de dados
  (LGPD), limites de requisição. O adaptador permite trocar sem mudar o motor.
- Nenhum SDK de LLM no frontend; nenhuma chave no cliente.

## 5. Cota e teto (decisão fechada)

- **Cota mensal baixa por loja** (valor definido no MASTER), contada em chamadas e em custo estimado.
- **Teto global** configurável no MASTER (para a plataforma inteira).
- **Reserva antes da chamada** (como a 0026): se a reserva não cabe, não chama.
- **Fallback silencioso:** sem cota, sem chave, provedor fora ou resposta inválida → o Centro de Comando mostra o texto
  determinístico do sinal. O usuário não vê erro; o MASTER vê o contador de fallbacks.
- **Cache:** explicação gerada fica em `autopilot_signals.ai_text` enquanto a evidência não mudar; resumo do dia gerado
  1×/dia.

## 6. Entrada e saída seguras

- **Entrada:** só números agregados, nomes de produtos e categorias da própria loja, e o texto determinístico do sinal.
  **Nunca** observações de pedidos, nomes/telefones/endereços de clientes, mensagens do NEXA ou texto livre de terceiros
  (proteção contra instruções maliciosas, ver `AUTOPILOT_SECURITY.md` §5).
- **Saída validada:** tamanho máximo; números citados precisam existir na evidência (mesma ideia da trava "preço sem
  base" do NEXA); texto que prometa ação executada, valor financeiro novo ou contato com cliente é descartado → fallback.
- **Rótulo:** textos com IA aparecem marcados como "explicação gerada" e sempre com a evidência ao lado.

## 7. Execução e disparo

- **Sem `pg_net` (até o go-live):** a explicação é pedida pela tela, numa Edge Function com o JWT do usuário, que confere
  a permissão do sinal e a cota; o resumo diário é gerado quando o dono abre o Centro de Comando pela primeira vez no dia.
- **Com `pg_net` (go-live):** o tick enfileira pedidos de texto numa fila no modelo da `nexa_event_queue` (idempotência,
  `SKIP LOCKED`, backoff, dead letter) e um worker processa.
- Tempo limite por chamada, poucas tentativas, nunca no caminho do pedido.

## 8. Testes exigidos

- Modelo falso: fallback quando sem cota, sem chave, com erro e com resposta inválida.
- Saída com número inventado ou promessa de ação é descartada.
- Nenhum dado de cliente no payload enviado ao modelo (teste que inspeciona a requisição).
- Bundle sem endpoints/chaves de LLM (varredura já usada no NEXA).
