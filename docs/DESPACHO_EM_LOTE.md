# Despacho em Lote — especificação, situação atual e plano

Documento de referência do módulo **DESPACHO EM LOTE**. Reúne:
- a especificação oficial recebida em 12/12/2026 (parte A);
- o que já existe em produção, seção por seção, com as lacunas reais (parte B);
- as decisões pendentes e o plano das próximas etapas (parte C).

Situação em 12/12/2026:
- A migração 0036 (`delivery_runs`) e a Etapa 2 (telas, talão com código e QR, E2E) estão em produção no main `1669568`.
- O Garçom Mesa foi publicado antes, como a especificação pede na seção 2.
- Esta etapa é **só documental**: nenhum código, banco ou dado (morge incluída) foi alterado.

Nomenclatura usada no código e no banco (decisão da etapa 1; parte B explica a correspondência):

| Especificação | ORDENA hoje | Na tela |
|---|---|---|
| lote (`delivery_batches`) | `delivery_runs` | "saída" |
| pedido do lote (`delivery_batch_orders`) | `deliveries` com `run_id` e `run_position` | "parada" |
| eventos do lote (`delivery_batch_events`) | não existe (ver lacunas) | — |
| `establishment_id` | `tenant_id` | — |

---

## Parte A — Especificação oficial (resumo fiel, por seção)

### A1. Visão geral
- Agrupar vários pedidos de delivery prontos em uma única saída, com um entregador.
- O responsável seleciona pedidos prontos, organiza a sequência, escolhe o entregador e confirma o despacho do lote.
- O entregador recebe o lote em MINHAS ENTREGAS.
- **Sem GPS próprio, rastreamento em tempo real ou distância por GPS.** Navegação pelos apps instalados (Google Maps, Waze).

### A2. Prioridade
- Antes: finalizar o Garçom Mesa, testes em ordenaapp.com.br, limpeza de QA, morge-check, validação em produção.
- Até lá: não mudar o fluxo de entregas, o CourierPanel nem o banco; nenhuma migração do recurso; nenhuma tela incompleta.
- Situação: pré-requisitos cumpridos (Garçom Mesa publicado em `c4394f6`/`2a17084`, ver PROGRESS). As etapas 1 e 2 já feitas foram aprovadas explicitamente antes, cada uma com validação completa.

### A3. Funcionamento geral
- Nome comercial: DESPACHO EM LOTE.
- Exemplo: pedidos #1051, #1052, #1053, #1054 → LOTE-0001, entregador Carlos, ordem manual 1051, 1052, 1054, 1053.
- O lote tem identificador próprio; cada pedido mantém identificador, status e histórico. **Não fundir pedidos.**

### A4. Central de Despacho (em ENTREGAS)
- Mostrar: pedidos prontos, aguardando atribuição, agrupados em lotes; entregadores disponíveis e ocupados; lotes em preparação, despachados e concluídos.
- Seleção múltipla com: número, cliente, bairro, endereço, valor, forma de pagamento, status, observações.
- Filtros: bairro, região, status, horário, forma de pagamento.
- Pode sugerir agrupamento por bairro/região; **não calcular distância**.
- Elegível: pronto, não saiu, sem outro lote ativo, não cancelado, do estabelecimento atual. Nunca em dois lotes ativos.

### A5. Criação e organização
- Fluxo: selecionar → entregador → sequência → revisar → confirmar criação → preparar despacho.
- Adicionar, remover, reordenar, **trocar entregador antes do despacho**, consultar endereços, ver resumo.
- Identificador público único por estabelecimento (LOTE-0001…), sem ser mecanismo de segurança e sem substituir o id interno.
- Estados: Em preparação, Aguardando despacho, Despachado, Em andamento, Parcialmente concluído, Concluído, Cancelado, com transições válidas definidas.

### A6. Entregadores
- Selecionar disponível; ver entregas em andamento, lotes atribuídos, quantidade por lote, histórico de despachos.
- Evitar sobreposição; disponibilidade e **capacidade configuradas pelo estabelecimento**.
- Manter associação estabelecimento, lote, entregador, pedidos, ordem e responsável pelo despacho.
- Troca de entregador antes da saída com registro no histórico; depois do despacho, só pelas regras de segurança e com registro.

### A7. Minhas Entregas (entregador)
- Seção MINHAS ROTAS / LOTES DE ENTREGA: identificador, quantidade, criação, despacho, status, paradas, sequência.
- Por parada: número, cliente, endereço, bairro, telefone autorizado, observações, pagamento quando necessário.
- Mobile-first, uso com uma mão, botões grandes.
- Fluxo: receber → consultar → ver sequência → iniciar saída → navegar até a 1ª → confirmar chegada/entrega → finalizar cada pedido → próxima → finalizar o lote quando todos estiverem concluídos ou tratados.
- Não obrigar conclusão simultânea; cada pedido com status próprio.

### A8. QR Code e código curto
- Talão: identificador, código curto, QR, cliente, bairro, endereço, dados de entrega.
- Em Minhas Entregas: **leitor de QR pela câmera** e digitação manual. Ao ler: identificar, validar estabelecimento e lote/entregador, mostrar o permitido, abrir o pedido.
- QR sem dados pessoais em texto aberto; validação no backend; sem acesso entre lojas/entregadores. **QR não é prova de entrega.**

### A9. Despacho em um toque
- Ação DESPACHAR LOTE com resumo prévio (lote, entregador, quantidade, sequência, conferência).
- Ao confirmar: validar lote, entregador e pedidos; garantir que nenhum foi cancelado/despachado por outro fluxo; registrar horário; atualizar status dos pedidos e do lote; **registrar o funcionário responsável**; gerar eventos de notificação; atualizar Minhas Entregas.
- Tudo ou nada (transação), proteção contra clique duplo e repetição, respeitando as regras atuais.

### A10. Navegação externa
- Proibido nesta versão: GPS próprio, rastreamento, monitorar localização, distância por coordenadas, melhor rota automática, mapa próprio.
- Ações: **Abrir no Google Maps, Abrir no Waze, Copiar endereço**; links corretos a partir do endereço validado; alternativa no navegador ou cópia se o app não existir.
- Paradas abertas uma a uma; arquitetura pode prever multiparadas no futuro. Não prometer rota mais rápida.

### A11. Notificações aos clientes
- No despacho, uma atualização por pedido. Texto sugerido: "Olá, [nome]! Seu pedido #[número] saiu para entrega! Nosso entregador já está a caminho. Obrigado por comprar conosco!"
- Uma por pedido, canal autorizado, **registrar status de envio, evitar duplicadas, registrar falhas, reprocessar com segurança**.
- **Não simular envio pelo WhatsApp.** Sem integração oficial: status no ORDENA + alternativas existentes.

### A12. Controle por parada
- Estados: Aguardando, Em deslocamento, Entregue, **Cliente ausente, Endereço incorreto, Recusada, Problema na entrega**, Cancelada (quando permitido); registrar ocorrências.
- Lote **Parcialmente concluído** até todos terem desfecho válido; não concluir só porque uma parada terminou; regras para resolver pendentes.

### A13. Confirmação de entrega
- Reutilizar o fluxo existente; se necessário, **PIN individual por pedido**: gerado com segurança, validado no backend, expira/invalida após uso, limite de tentativas, data/hora e entregador registrados. Nunca um PIN para o lote todo.

### A14. Histórico e relatórios
- Histórico de lotes: identificador, entregador, pedidos, quantidade, criação, despacho, conclusão, status final, responsável pela montagem e pelo despacho.
- Filtros: data, entregador, status, bairro, identificador.
- Indicadores reais: total de lotes, pedidos despachados em lote, média por lote, concluídos, parcialmente concluídos, entregas com ocorrência.

### A15. Banco de dados
- Proposta conceitual `delivery_batches`, `delivery_batch_orders`, `delivery_batch_events`, **adaptada à arquitetura existente, sem duplicar o que já existe**, migrações versionadas e reversíveis.

### A16. Segurança e multi-tenant
- RLS nas tabelas novas; verificação de estabelecimento, entregador e permissões; sem inclusão duplicada; sem alteração indevida; validação no backend; auditoria; proteção de dados pessoais; nenhuma chave administrativa no frontend.
- Entregador vê só seus lotes e pedidos; estabelecimento nunca vê lotes de outro.

### A17. Integração com o existente
- Estudar CourierPanel, Minhas Entregas, entregadores, status, atribuição, impressão, notificações, WhatsApp.
- **Não criar um segundo sistema de entregas; não quebrar o despacho individual**; os dois fluxos coexistem, com regras claras de transição.

### A18. Design
- Design System do ORDENA (Manrope, preto/branco/cinza, laranja de destaque, Lucide, minimalista).
- Central: seleção rápida, endereços legíveis, organização das paradas, entregadores claros, resumo, confirmação segura. Minhas Entregas mobile-first, sem excesso.

### A19. Testes obrigatórios (25)
1 seleção múltipla · 2 criação · 3 entregador · 4 sequência · 5 remoção antes do despacho · 6 duplicidade em lotes ativos · 7 despacho · 8 atualização dos pedidos · 9 CourierPanel · 10 Minhas Entregas · 11 leitura de QR · 12 código manual · 13 Google Maps · 14 Waze · 15 conclusão por parada · 16 entrega parcial · 17 ocorrências · 18 conclusão do lote · 19 histórico · 20 notificações · 21 requisições duplicadas · 22 isolamento · 23 permissões · 24 convivência com entregas individuais · 25 experiência mobile. Automatizar quando possível; tela que renderiza não é recurso pronto.

### A20–A22. Documentação, futuro e resultado
- Documentar objetivo, regras, dados, fluxos, permissões, integrações, limitações e evoluções.
- Fora do escopo: GPS, rastreamento, distância, otimização de rota, previsão de chegada, mapa próprio, geolocalização, integração avançada de mapas. Sem dependências para o futuro.
- Resultado: loja agrupa, escolhe entregador e ordena; entregador recebe, identifica por código/QR, navega por app externo e confirma cada entrega; sistema controla pedidos, lote e histórico.

---

## Parte B — O que já existe × especificação (lacunas reais)

Legenda: ✅ atende · 🟡 atende em parte · ❌ não existe.

### B1. Estrutura de dados (A15) — 🟡
Existe (0036, só aditiva):
- `delivery_runs`: `id`, `tenant_id`, `courier_id`, `status` (`open`, `dispatched`, `closed`, `cancelled`), `created_by`, `created_at`, `dispatched_at`, `closed_at`.
- `deliveries` (tabela de sempre) ganhou `run_id`, `run_position` (1–99) e `checked_at`; já tinha `status` (`assigned`, `picked_up`, `delivered`, `failed`, `cancelled`), `notes`, `assigned_by`, `assigned_at`, `picked_up_at`, `delivered_at`.
- Uma entrega por pedido (`unique (tenant_id, order_id)`): o pedido nunca fica em dois lotes, por construção.

A especificação pede para reutilizar e não duplicar: `delivery_runs` = `delivery_batches` e `deliveries` = `delivery_batch_orders`. **Recomendação: manter os nomes atuais** (renomear quebraria o que está em produção sem ganho).

Lacunas:
- ❌ `batch_code` público (LOTE-0001) por estabelecimento.
- ❌ `dispatched_by` (quem despachou) e `updated_at` em `delivery_runs`.
- ❌ ocorrência por parada (`delivery_occurrence`): hoje só `failed` com texto fixo em `notes`.
- ❌ `delivery_batch_events`: não há trilha de eventos do lote. O histórico hoje vem de `order_status_history` (por pedido) e dos horários; `delivery_runs` e `deliveries` não têm gatilho de auditoria.

### B2. Estados do lote (A5) — 🟡

| Especificação | Hoje |
|---|---|
| Em preparação | `open` |
| Aguardando despacho | `open` com todos os pacotes conferidos (derivável, não exibido como estado) |
| Despachado | `dispatched` |
| Em andamento | `dispatched` com alguma parada finalizada (derivável) |
| Parcialmente concluído | ❌ não existe: a saída vira `closed` sozinha quando nenhuma parada segue pendente, **mesmo com paradas `failed`** |
| Concluído | `closed` |
| Cancelado | `cancelled` |

Lacuna real: o encerramento automático trata "não entregue" como desfecho final. A especificação exige "parcialmente concluído" até cada pendência ser resolvida, com regras de resolução.

### B3. Estados por parada e ocorrências (A12) — 🟡
- Hoje: `assigned` (aguardando) → `picked_up` (em deslocamento) → `delivered` ou `failed`; `cancelled` existe.
- ❌ Motivos: cliente ausente, endereço incorreto, recusada, problema na entrega. Recomendação: **coluna de motivo** em `deliveries` (aditiva), sem multiplicar estados, para não mexer nas transições validadas.
- 🟡 Resolução de pendências: depois de um `failed` o pedido continua "Saiu para entrega"; a loja vê "Não entregue" e pode reatribuir pelo seletor de sempre ou mudar o pedido na tela Pedidos. ❌ Não há ações próprias de "voltar para a loja", "nova tentativa" ou "cancelar" ligadas à saída, nem registro do motivo.

### B4. Central de Despacho (A4, A5) — 🟡
Existe na tela Entregas (componente `DeliveryRuns`):
- ✅ "Prontos para sair", com seleção múltipla, número, cliente, endereço (com bairro) e valor;
- ✅ montar a saída, escolher entregador com login, adicionar, tirar, subir/descer, desfazer, resumo (a cobrar, troco), folha impressa;
- ✅ saídas em montagem e na rua, com "x de y conferidos" em tempo real;
- ✅ elegibilidade validada no banco (Pronto, sem outra saída ativa, não cancelado, mesma loja; máx. 20 paradas).

Lacunas:
- ❌ página própria "Central de Despacho" (hoje é uma seção dentro de Entregas);
- ❌ forma de pagamento, status e observações na lista de prontos (estão só na folha e no painel do entregador);
- ❌ filtros (bairro, região, status, horário, pagamento) e sugestão de agrupamento por bairro;
- ❌ entregadores disponíveis × ocupados e lotes concluídos;
- ❌ trocar o entregador de uma saída em montagem (hoje: desfazer e montar de novo);
- ❌ passo de revisão antes de criar (hoje cria direto, depois permite ajustar);
- ❌ capacidade configurável pela loja: hoje são regras fixas (20 paradas, uma saída em montagem e uma na rua por entregador).

### B5. Despacho em um toque (A9) — 🟡 (decisão de fluxo)
- Hoje quem confirma a saída é o **entregador**, depois de conferir cada pacote pelo código (decisão aprovada na etapa 1). A confirmação é transacional, tudo ou nada, revalida pedidos e entregador, bloqueia a linha (sem duplicidade por clique repetido) e reaproveita `courier_update_delivery` (pedido → "Saiu para entrega", histórico, acompanhamento).
- A especificação descreve "DESPACHAR LOTE" pela loja, registrando o funcionário responsável.
- Lacunas: ❌ ação de despacho pela loja; ❌ registro de quem despachou; ❌ geração de eventos de notificação.

### B6. Minhas Entregas (A7) — 🟡
- ✅ quadro "Saída para conferir" e, depois da saída, cards na ordem da loja com "Parada X de Y", número, cliente, endereço, telefone, observações e pagamento/troco; mobile-first, botões de 48 px.
- ✅ cada parada concluída individualmente ("Entregue" ou "Não entregue").
- ❌ seção "Minhas rotas / lotes" com identificador, horários e status do lote; ❌ histórico do entregador.

### B7. QR e código curto (A8) — 🟡
- ✅ talão de entrega com código curto `número-dígito` (Luhn), QR, cliente, endereço com bairro e dados de entrega; retirada, balcão e mesa saem sem o bloco.
- ✅ QR sem dados pessoais (só loja + código); validação no banco, restrita à saída em montagem do próprio entregador; sem acesso entre lojas; QR não confirma entrega.
- ✅ digitação manual do código.
- 🟡 leitura: hoje pela **câmera nativa do celular**, que abre o link e confere sozinha (inclusive passando pelo login). ❌ não há leitor embutido na página. Observação técnica: a API de leitura do navegador não existe no Safari do iPhone; um leitor embutido exige decodificador próprio ou uma dependência (decisão abaixo).
- ✅ ler o código durante a rota abre a parada (etapa 5): o mesmo QR do talão confere na montagem e, na rua, leva à parada certa (foco e destaque); também por digitação em "Abrir parada".
- Observação: o código usa o número do pedido (previsível), mas não é mecanismo de segurança. O banco só aceita códigos da saída do próprio entregador, exatamente como a especificação pede.

### B8. Navegação externa (A10) — ✅ (etapa 5)
- ✅ nada de GPS, rastreamento ou distância; ordem das paradas definida pela loja.
- ✅ "Google Maps" (link oficial de busca) e "Waze" (deep link oficial `waze.com/ul?q=…&navigate=yes`), só com o texto do endereço cadastrado; cidade/UF da loja completam o endereço (o checkout não pede cidade).
- ✅ "Copiar endereço" (endereço completo numa linha, com complemento).
- ✅ validação antes do link: sem rua ou sem número (ou número inválido) desativa os mapas e orienta ligar ou registrar "Endereço incorreto"; "s/n", sem bairro ou sem cidade abrem com aviso.

### B9. Notificações (A11) — 🟡
- ✅ o pedido passa a "Saiu para entrega" no despacho; a página de acompanhamento do cliente atualiza em tempo real (canal interno, sem simulação).
- ✅ botão "Avisar" (wa.me) por cliente, depois da saída, com texto de posição ("Você é a próxima parada…"); nada é enviado sozinho.
- ❌ registro de aviso aberto, contra duplicidade e para reprocessar (hoje só a vitrine registra a abertura do WhatsApp).
- ❌ texto sugerido pela especificação (hoje o texto é de posição na rota).
- Envio automático: depende da API oficial (`whatsapp_mode = cloud_api`, reservado e **não validado**). Continua fora até haver credenciais e validação real.

### B10. Confirmação de entrega (A13) — ✅ fluxo atual / ❌ PIN
- O fluxo existente é reutilizado: o entregador toca "Entregue" (o "Não entregue" pede confirmação), com horário em `delivered_at` e o entregador na própria linha; o pedido passa a "Entregue" com histórico.
- ❌ PIN por pedido: não existe. A especificação diz "caso necessário" (decisão abaixo).

### B11. Histórico e relatórios (A14) — ❌
- Os dados de horário existem (criação, despacho, encerramento, por parada).
- ❌ tela de histórico, filtros e indicadores; ❌ responsável pelo despacho (B1).

### B12. Segurança (A16) — ✅ com 2 ajustes
- ✅ RLS em `delivery_runs` (só leitura direta: `deliveries.view` ou o próprio entregador); escritas só por funções que checam permissão (`deliveries.manage` / `deliveries.update_own`) e loja; chaves compostas `(tenant_id, id)`; sem chave administrativa no frontend; dados mínimos ao entregador; isolamento testado (test:db e E2E).
- 🟡 auditoria: sem trilha própria do lote (B1).
- 🟡 recusas "não encontrado" (P0002) chegam como HTTP 500 pela API (padrão antigo, também nas funções de entrega anteriores). A tela já valida antes; nas funções novas, usar um código que vire 4xx.

### B13. Convivência com o fluxo individual (A17) — ✅
- O despacho individual segue igual (atribuir, "Peguei o pedido", "Entregue"); as 4 funções antigas de entrega estão com os mesmos hashes.
- Regras claras: parada de saída em montagem não sai pelo "Peguei o pedido" avulso; reatribuir pelo seletor tira a entrega da saída; entrega já com o entregador na rua não entra em saída.

### B14. Testes obrigatórios (A19)
Cobertos hoje (test:db 849, vitest, E2E `e2e-dispatch` 55 verificações): 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 18 (encerramento automático), 21, 22, 23, 24, 25, e 11 pela câmera nativa (QR lido via OpenCV na validação).
Faltam: 11 (leitor embutido, se aprovado), 13/14 como verificação de link (Waze não existe), 16 (entrega parcial como estado), 17 (motivos), 19 (histórico), 20 (registro de notificações).

---

## Parte C — Decisões pendentes e plano

### C1. Decisões que dependem do proprietário
1. **Nomes no banco:** manter `delivery_runs`/`deliveries` (recomendado) ou renomear para `delivery_batches`?
2. **Quem despacha:** (a) só o entregador após conferir (atual); (b) só a loja; (c) recomendado: a loja pode despachar quando a conferência estiver completa, ou o entregador confirma; nos dois casos fica registrado quem despachou.
3. **Ocorrências e pendências:** motivos (ausente, endereço incorreto, recusada, outro problema) e o que fazer depois. Proposta: "voltar para a loja" (pedido volta a Pronto e pode entrar em outra saída), "nova tentativa" e "cancelar pedido" (com permissão de pedidos). A saída fica Parcialmente concluída até todas resolverem.
4. **PIN de entrega:** não nesta versão (recomendado; o fluxo atual atende) ou PIN opcional por loja.
5. **Leitor de QR embutido:** manter a câmera nativa (recomendado para a 1ª versão; sem dependência) ou leitor na página (decodificador próprio, mais trabalho, ou biblioteca externa).
6. **Capacidade configurável:** máximo de paradas por saída e saídas simultâneas por entregador nas Configurações da loja (padrão = regras atuais).
7. **Central de Despacho:** página própria no menu Entregas (recomendado) ou seção ampliada na tela atual.

### C2. Etapas propostas (cada uma com validação completa e aprovação antes do main)
- **Etapa 3 — banco (migração 0037, só aditiva, com rollback testado):**
  - `delivery_runs.code` por loja (LOTE-0001, contador por estabelecimento), `dispatched_by`, `updated_at`;
  - motivo de ocorrência em `deliveries`;
  - tabela `delivery_run_events` (RLS, só leitura; escrita pelas funções: criada, entregador trocado, parada adicionada/removida/reordenada, despachada, ocorrência, resolvida, concluída, cancelada, aviso aberto);
  - estado "parcialmente concluído" e funções `change_run_courier`, `resolve_run_stop`, `store_dispatch_run` (conforme decisão 2) e registro de aviso aberto;
  - capacidade por loja (decisão 6);
  - erros "não encontrado" com código que vire 4xx nas funções novas.
  - Sem tocar funções, políticas ou dados existentes; pedidos e fluxo individual iguais.
- **Etapa 4 — Central de Despacho (loja):** página própria; lista com pagamento, status e observações; filtros; sugestão por bairro; entregadores disponíveis/ocupados; troca de entregador; revisão antes de criar; despacho pela loja (decisão 2); lotes concluídos; código LOTE na tela e na folha.
- **Etapa 5 — Minhas Entregas:** seção "Minhas rotas" com identificador, horários e status; Google Maps, Waze e Copiar endereço com validação; motivos de ocorrência em botões grandes; leitura de código também durante a rota.
- **Etapa 6 — avisos e histórico:** texto de "saiu para entrega" da especificação; registro de aviso aberto (sem duplicar, com "aviso aberto às hh:mm" e reabrir seguro); tela de histórico com filtros e indicadores reais.
- **Etapa 7 — fechamento:** PIN e leitor embutido se aprovados; E2E ampliado cobrindo os 25 testes; bateria completa local, prévia e produção; limpeza de QA; morge-check; documentação.

### C3. Limitações da primeira versão (mantidas)
Sem GPS, rastreamento, distância, rota otimizada, previsão de chegada, mapa próprio ou envio automático de WhatsApp sem a API oficial validada. A ordem das paradas é a da loja; o sistema nunca promete "a rota mais rápida".

### C4. Evoluções futuras (fora do escopo)
GPS e rastreamento, distância, otimização de rotas, previsão de chegada, mapa próprio, geolocalização compartilhada, multiparadas no app de mapas, WhatsApp pela API oficial. Nenhuma dependência será adicionada para elas agora.

---

## Parte D — Andamento
- 12/12/2026: decisões C1 aprovadas (manter nomes; despacho pela loja ou pelo entregador; 4 motivos + parcial + resolução; sem PIN; câmera nativa; capacidade por loja; Central como página própria).
- Etapa 3 (0037) aplicada em produção em 12/12/2026, junto com a etapa 4 (37 migrações; objetos antigos, morge e planos com os mesmos hashes).
- Etapa 5 (Minhas rotas) pronta no `fase-h-wip`, sem migração (usa a 0037 e o que a RLS já deixa o entregador ler). Validada no Supabase local: `e2e-routes` 53/53, `e2e-dispatch` 125/125, `e2e-staff` 49/49, `e2e-owner` 53/53; 338 unitários. Publicada em produção (main `5f70d4f`, 15/12/2026): bateria de 17 suítes verde, com `e2e-routes` 53/53 e `e2e-dispatch` 125/125 em ordenaapp.com.br; a publicação também corrigiu um clique ignorado na Central (botões desativados enquanto outra ação grava).
- Etapa 4 (Central de Despacho) publicada em 12/12/2026 (main `cfdf328`, ordenaapp.com.br). Bateria completa em produção sem falha (despacho 125/125 com troca de entregador pela tela; outras 15 suítes e prévia do link 24/24). Montagem, conferência, despacho e pendências ficam na Central; a atribuição individual e o cadastro de entregadores continuam em Entregas. Próxima: etapa 5 (tela do entregador).
