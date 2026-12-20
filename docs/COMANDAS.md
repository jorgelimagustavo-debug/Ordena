# ORDENA Comandas

Atendimento no salão, no balcão e no bar: **comandas numeradas** e **mesas**, com cliente, responsável, rodadas para a
cozinha, pedido de conta e histórico. Evolução do Garçom Mesa (migrações 0034/0035), sem sistema paralelo: cada rodada
continua sendo um pedido normal (`orders`, `dine_in`/`manual`), calculado no servidor por `price_order`, que segue
cozinha, impressão, estoque e financeiro como qualquer pedido.

Disponível em **todos os planos** (BASIC, PRO e MASTER) pelo recurso `order_management`, que já está ligado nos três.
Nenhum plano, preço ou direito mudou.

Tela: **Operação › Comandas e mesas** (`/app/<loja>/mesas`, mesma rota de antes).

## Fases

| Fase | Escopo | Estado |
|---|---|---|
| 1. Comandas e mesas | Comanda numerada, mesa com cliente/responsável/observações, status das mesas, setores, pedir a conta, servir rodada, linha do tempo, histórico com filtros, papel Garçom | **Publicada em 19/12/2026** (migração 0042) |
| 1.5 Reservas de Mesa | Reserva por dia e horário no fuso da loja, horários e mesas livres, mesa automática ou escolhida, trava de conflito, Sentar (vira comanda), não veio, cancelar, link wa.me opcional | **Publicada em 20/12/2026** (migração 0043) |
| 2. Conta e pagamento | Pagamentos parciais e com várias formas, divisão de conta, desconto, taxa de serviço (desligada por padrão, configurável por loja), pré-conta e comprovante, receita no Financeiro por pagamento | **Publicada em 20/12/2026** (migração 0044) |
| 3. Itens e transferências | Transferir itens entre comandas, remover/editar itens com motivo, tudo na linha do tempo | **Publicada em 20/12/2026** (migração 0045) |
| 4. Cozinha e impressão | "Entregue ao cliente" por rodada, impressão só dos itens novos (80 mm / 58 mm), ticket com mesa/comanda, rodada e responsável | **Pronta no branch `feat/comandas-cozinha`**, aguardando aprovação (migração 0046) |

Decisões aprovadas pelo proprietário (19/12/2026):
1. Receita no Financeiro ligada a cada pagamento da conta, sem duplicar a rodada; delivery e balcão inalterados (fase 2). Na fase 1 continua a regra atual: cada rodada paga vira uma receita.
2. Novo papel de **acesso** "Garçom", sem Financeiro; lojas existentes recebem o papel sem membros, exceto a morge e as lojas de teste.
3. Taxa de serviço desligada por padrão e configurável por loja (fase 2).
4. Status na cozinha continua por rodada.
5. Disponível em todos os planos via `order_management`.

## Como funciona (fase 1)

### Abas da tela
- **Visão geral:** números do momento (comandas abertas, mesas ocupadas, aguardando pagamento, valor em aberto), as comandas abertas e o quadro das mesas.
- **Comandas:** só as comandas numeradas abertas, com busca por número, cliente ou responsável.
- **Mesas:** quadro das mesas com filtro por setor e por situação.
- **Histórico:** atendimentos de hoje, 7 ou 30 dias (no fuso da loja), com filtros de tipo, situação, responsável e busca. Tocar abre a comanda (só leitura quando encerrada).

### Nova comanda
Botão **Nova comanda** com dois tipos:
- **Comanda:** número opcional. Vazio = o menor cartão livre já usado ou o próximo número (`Comanda 01`, `Comanda 02`…). Número já aberto é recusado, sem duplicar.
- **Mesa:** escolhe uma mesa livre (também as reservadas ou aguardando limpeza).
- Em ambos: nome do cliente, telefone, quantas pessoas, responsável e observações, todos opcionais.
  - **Telefone:** liga a comanda ao cliente **já cadastrado** no CRM (mesmo número, com ou sem 55); nunca cria cadastro.
  - **Responsável:** por padrão quem abriu. Escolher outra pessoa exige `tables.manage` (gerente/proprietário).

### Reaproveitamento do número
O cartão numerado (`dining_tables` com `kind = 'tab'`) é físico e reutilizável. Cada abertura é uma sessão nova em
`table_sessions`; o histórico de cada sessão fica guardado. Fechar a comanda libera o número.

### Situação da comanda
| Situação | Quando |
|---|---|
| Aberta | sem rodadas (ou só canceladas) |
| Em atendimento | com rodadas |
| Aguardando pagamento | o garçom tocou em **Pedir a conta** |
| Encerrada | conta fechada |
| Cancelada | fechada sem pedidos |

### Situação da mesa
Livre, **Reservada**, **Aguardando limpeza** (marcadas pela equipe quando a mesa está sem comanda), Ocupada e Aguardando
pagamento. Abrir a mesa tira o aviso de reservada/limpeza.

### O que cada papel faz
| Ação | Garçom | Atendente | Gerente / Proprietário | Cozinha |
|---|---|---|---|---|
| Ver comandas e mesas | sim | sim | sim | não |
| Abrir comanda/mesa, lançar rodadas, servir rodada pronta, pedir a conta, editar dados, status da mesa | sim | sim | sim | não |
| Escolher outro responsável, trocar responsável, trocar de mesa, fechar a conta | não | não | sim | não |
| Cadastrar/apagar mesas e setores | não | não | sim | não |
| Ver o telefone do cliente na comanda | não | sim (`customers.view`) | sim | não |
| Financeiro, clientes, relatórios, configurações | não | conforme o papel | conforme o papel | não |

### Papel de acesso "Garçom" × cargo "Garçom" do Contas a pagar
- **Papel de acesso** (`roles.base_role = 'waiter'`, 0042): o que a pessoa pode fazer no painel. Só `tables.view` e `tables.create`.
- **Cargo de pagamento** (`payroll_payees.job_title = 'waiter'`, 0040): só descreve a quem a loja paga no Contas a pagar.
- São independentes: o papel de acesso não dá nenhuma permissão financeira, e o cargo não dá acesso ao painel. Ao cadastrar um membro com papel Garçom no Contas a pagar, o cargo sugerido é Garçom (só sugestão).

### Linha do tempo
Cada comanda guarda os eventos em `table_session_events`, gravados por gatilhos (não dependem da tela): aberta, rodada
lançada, trocada de mesa, conta pedida, pedido de conta desfeito, responsável trocado, dados atualizados, conta fechada e
cancelada. Mostra quem fez e quando. Nunca guarda telefone.

### Cadastro (Gerenciar mesas)
- Mesas: nome, **lugares** (1 a 99) e **setor**; desativar (some do quadro, histórico preservado) ou **apagar** só se nunca teve atendimento.
- Setores: criar e apagar (as mesas ficam sem setor, não são apagadas).

### Fechar a conta (fase 1; substituído pela fase 2 abaixo)
Igual ao Garçom Mesa: gerente/proprietário escolhe a forma aceita pela loja; rodadas prontas viram servidas; cada rodada
paga entra no Financeiro como receita pela regra que já existe (sem duplicar). Comanda sem pedidos é cancelada.

## Banco (migração 0042, aditiva)
Ver `docs/DATABASE_SCHEMA.md`. Resumo:
- `dining_tables` + `kind`, `tab_number`, `name`, `capacity`, `sector_id`, `manual_status` (mesas existentes viram `table`, livres).
- `table_sessions` + `customer_name`, `customer_phone`, `customer_id`, `responsible_id`, `notes`, `payment_requested_at`, `payment_requested_by`.
- Tabelas novas `dining_sectors` e `table_session_events`, com RLS desde a criação.
- Funções novas: `open_tab`, `open_service`, `request_bill`, `set_table_status`, `update_session_info`, `set_session_responsible`,
  `serve_table_round`, `delete_dining_table`, `service_staff`, `service_history`. `table_board` e `table_session_detail` foram
  substituídas mantendo todas as chaves antigas. `open_table`, `add_table_round`, `transfer_table` e `close_table` não mudaram.
- Papel Garçom: checks de `base_role` ampliados, modelo `waiter` (`tables.view`, `tables.create`), `provision_tenant` cria o
  papel nas lojas novas; lojas existentes recebem o papel sem membros, **exceto a morge e as lojas `is_test`**.

## Testes
- `supabase/tests/99_comandas.sql` (107 asserções): numeração, reaproveitamento, duplicidade, cliente do CRM sem criar
  cadastro, telefone escondido de quem não vê clientes, responsável, status da mesa, pedir a conta, servir, linha do tempo,
  fechamento e financeiro por rodada, setores, tipo imutável, apagar só sem histórico, histórico com filtros, papel Garçom
  sem financeiro e isolamento entre lojas.
- `src/lib/comandas.test.ts`: situação da comanda e da mesa, quadro, busca, formulário, linha do tempo e histórico.
- `scripts/e2e-comandas.mjs` (54 verificações, só Supabase local): dono cadastra mesas/setor; garçom no celular abre
  comanda, lança rodada, pede a conta, reserva mesa, abre mesa com cliente; dono fecha a conta, troca responsável, libera
  mesa e filtra o histórico; reaproveitamento do número; isolamento.
- Regressão: `scripts/e2e-tables.mjs` (Garçom Mesa) 52/52 contra a tela nova.

## Limitações da fase 1
- Sem pagamento parcial, divisão de conta, desconto, taxa de serviço ou pré-conta (resolvido na fase 2, abaixo).
- Sem transferência de itens nem edição/remoção de item lançado (fase 3).
- Impressão continua por pedido/rodada como hoje (a fase 4 imprime só os itens novos, abaixo).
- Reservas com data e hora chegaram na fase 1.5 (abaixo). O status manual "Reservada" continua existindo para marcar a mesa na hora.
- Nenhum PIX ou pagamento é simulado.

## Reservas de Mesa (fase 1.5, migração 0043)

Aba **Reservas** na tela Comandas e mesas. A reserva separa uma mesa do salão num dia e horário; na chegada, **Sentar**
abre a comanda da mesa pelo mesmo caminho da abertura normal (`private.open_session`), sem sistema paralelo.

### Formulário "Nova reserva" (celular primeiro)
Campos, nesta ordem:
1. **Nome do cliente** (obrigatório).
2. **E-mail (opcional):** só fica registrado para contato. O ORDENA **não envia e-mail de reserva** (não há envio
   transacional de reservas ativo) e a tela diz isso.
3. **Telefone (opcional):** liga a reserva a um cliente **já cadastrado** no CRM pelo telefone; nunca cria cadastro.
4. **Pessoas** (1 a 99).
5. **Dia:** de hoje até a antecedência máxima (padrão 60 dias), na data da loja.
6. **Horário:** só aparecem horários **com mesa livre para aquela quantidade de pessoas**. Sem nenhum:
   "Nenhum horário livre neste dia. Tente outro dia ou menos pessoas." Dia sem funcionamento: "A loja não abre neste dia."
7. **Mesa (opcional):** "Automática" (a menor mesa livre que comporta as pessoas) ou uma das mesas livres no horário.
8. **Observação.**
9. **Reservar mesa** (botão principal, largura total no celular) e **Cancelar** logo abaixo.

### Regras
- **Horários:** saem do horário de funcionamento da loja (`tenant_settings.opening_hours`) no **fuso da loja**
  (`tenants.timezone`). Loja sem horários cadastrados: das 11:00 às 23:00. Faixa que passa da meia-noite (ex.: 18:00–02:00)
  oferece a madrugada no mesmo dia escolhido. Só horários futuros.
- **Configuração** (gerente/proprietário, "Configurar reservas"): duração da reserva (padrão 2 h), intervalo entre
  horários (15, 30 ou 60 min; padrão 30) e antecedência máxima (padrão 60 dias). Sem configuração salva, valem os padrões.
- **Mesas:** só mesas do salão ativas (comandas numeradas e mesas desativadas não entram). Mesa sem lugares cadastrados
  aceita qualquer quantidade e é a última opção da escolha automática.
- **Trava de conflito no banco:** duas reservas confirmadas nunca se sobrepõem na mesma mesa. Um gatilho em
  `table_reservations` pega um *advisory lock* por loja e confere a sobreposição antes de gravar, valendo para qualquer
  gravação, inclusive simultânea (testado com duas gravações ao mesmo tempo). Sem extensão nova.
- **Editar:** só reserva confirmada. Na edição, "Automática" mantém a mesa atual se ela ainda servir. Contato fica como
  está para quem não vê clientes.
- **Situações:** Confirmada, Sentou, Não veio, Cancelada. "Atrasada" aparece 15 min depois do horário. "Não veio" só depois
  do horário; cancelada ou "não veio" pode ser desfeita enquanto o horário não acabou e a mesa continuar livre.
- **Sentar:** de 3 h antes do horário até 3 h depois do fim. Se a mesa reservada ainda estiver ocupada, a tela avisa e
  oferece outra mesa livre (o servidor recusa mesa ocupada ou com outra reserva no horário). A comanda abre com nome,
  telefone, pessoas e observação da reserva, e quem sentou fica como responsável.
- **Quadro:** a mesa com reserva confirmada nas próximas 2 horas mostra "Reserva 20:00 · Ana".
- **WhatsApp:** botão opcional com link `wa.me` e a mensagem da reserva, para a equipe abrir se quiser. Nada é enviado
  automaticamente. Só aparece para quem pode ver clientes e quando há telefone.
- **Mesa com reserva** não pode ser apagada (desative).

### Quem faz o quê
| Ação | Permissão |
|---|---|
| Ver a agenda | `tables.view` |
| Criar, editar, Sentar, cancelar, "não veio" | `tables.create` (Garçom, Atendente, Gerente, Proprietário) |
| Configurar reservas | `tables.manage` (Gerente, Proprietário) |
| Ver telefone e e-mail | também `customers.view` |

O **Garçom** continua só com `tables.view` e `tables.create`: reserva e senta clientes, mas não vê telefone nem e-mail,
nem Financeiro, clientes, relatórios ou configurações. Nenhuma permissão nova e nenhum recurso de plano novo.

### Banco (0043, aditiva)
- `table_reservations` (nova): mesa, cliente (nome, e-mail, telefone, vínculo opcional com `customers`), pessoas, início e
  fim, situação, observação, comanda gerada, quem criou. RLS: leitura direta só com `tables.view` **e** `customers.view`;
  sem escrita direta.
- `reservation_settings` (nova, opcional): duração, intervalo e antecedência. Tabela própria para não mexer em `tenant_settings`.
- Funções: `reservation_slots`, `save_reservation`, `set_reservation_status`, `seat_reservation`, `reservations_day`,
  `save_reservation_settings`; `delete_dining_table` substituída (mesmas chaves, recusa mesa com reserva).
- Sem auditoria em `audit_logs` para reservas, para não copiar contato do cliente para o log.

### Testes
- `supabase/tests/99_reservations.sql` (98 asserções): horários no fuso, faixa da madrugada, loja fechada, sem horários
  cadastrados, capacidade, mesa automática e escolhida, conflito (inclusive gravação direta), validações, contato escondido
  do garçom, editar, cancelar, desfazer, "não veio", Sentar (comanda, mesa ocupada, outra mesa, outra reserva), configuração,
  mesa com reserva, isolamento entre lojas, visitante e papel Garçom sem financeiro.
- `src/lib/reservations.test.ts`: datas da loja, formulário, horários e mesas, mensagens, agenda, aviso do quadro e wa.me.
- `scripts/e2e-reservas.mjs` (51 verificações, só Supabase local): formulário no celular (ordem dos campos, mensagens,
  botões), horários e mesas filtrados, gravações simultâneas, dono com contato e wa.me, editar, cancelar e desfazer,
  configurar, aviso no quadro, Sentar (inclusive com a mesa ocupada) e isolamento.

### Limitações da fase 1.5
- Sem reserva pelo cliente na vitrine (só a equipe reserva).
- Sem envio automático de e-mail ou WhatsApp.
- Sem lista de espera nem junção de mesas para grupos grandes.
- O painel usa o tema claro do Design System; o tema noturno continua só nas páginas públicas.

## Conta e pagamento (fase 2, migração 0044)

Tudo é calculado e validado no servidor; a tela só sugere valores. Nenhum PIX, cartão ou banco é integrado ou simulado:
cada pagamento é um **registro manual** do que a loja recebeu (para Pix, a tela lembra de conferir no app do banco).

### A conta
- **Consumo** = soma das rodadas não canceladas. **Desconto** (valor ou %) vem antes da taxa.
- **Taxa de serviço** = (consumo − desconto) × %, arredondada ao centavo. Desligada por padrão; a loja liga em
  **Comandas e mesas › Taxa de serviço** (0,01 a 30%, ex.: 10%). Quem fecha a conta pode tirar a taxa de uma conta
  (0%), pôr outro % (até 30%) ou voltar ao padrão da loja. A pré-conta diz "A taxa de serviço é opcional."
- **Total** = consumo − desconto + taxa. **Pago** = pagamentos ativos (+ rodadas já pagas por outro caminho).
  **Saldo restante** sempre visível na comanda e no diálogo da conta.

### Fechar conta (gerente/proprietário, `tables.manage`)
Diálogo **Fechar conta · {mesa}** (celular primeiro):
- **Forma de pagamento**: só as formas aceitas pela loja.
- **Como pagar**: *Valor* (vazio = saldo; pode ser parcial), *Dividir igual* (N pessoas; a próxima parte é o saldo ÷
  partes que faltam, ao centavo) ou *Por itens* (escolhe itens e quantidades ainda não pagos; o valor leva a parte
  proporcional de desconto e taxa e é limitado ao saldo).
- **Dinheiro**: valor recebido opcional, com troco calculado (o servidor recusa recebido menor que o pagamento).
- Botão principal: **Receber R$ x** (parcial) ou **Fechar conta · R$ x** quando o valor quita o saldo (registra o
  pagamento e fecha). Com saldo zero: **Fechar conta · R$ total**.
- **Desconto**: valor ou %, **motivo obrigatório** (3 a 200 letras), com nome de quem aplicou e hora. Não pode deixar o
  total menor do que já foi pago.
- **Estornar** um pagamento (só com a comanda aberta): motivo obrigatório; a receita é **cancelada** no Financeiro e o
  valor volta ao saldo. O estornado fica riscado na lista com o motivo.
- **Fechar com saldo…**: exceção autorizada (ex.: cortesia, cliente saiu sem pagar). Exige motivo e confirmação; o
  saldo não recebido fica registrado na comanda (`paid_amount` < `total`, `close_reason`) e na linha do tempo
  (`force_closed`). Nenhuma receita é criada para o que não foi recebido.
- Rodada ainda na cozinha: aceita pagamento parcial, mas **não fecha** até tudo estar pronto ou servido.
- Comanda sem pedidos e sem pagamentos: **Liberar mesa** (cancelada, sem cobrança), como antes.

### Financeiro
- **Cada pagamento vira uma receita** (`financial_transactions.table_payment_id`, categoria vendas, "{mesa} · pagamento da
  conta"), confirmada, na forma do pagamento. Estorno cancela essa receita.
- As rodadas pagas pelo fechamento **não geram segunda receita**: o gatilho `private.order_payment_to_finance` (0003) só
  pula a receita por pedido dentro do fechamento da conta (marca de transação `ordena.table_settle`). Uma rodada paga por
  outro caminho antes do fechamento continua gerando a receita dela e entra como já paga na conta, sem duplicar.
- **Delivery e balcão não mudam** (testado em `99_table_billing.sql`).
- `close_table` (usada pelo Garçom Mesa e por integrações) continua existindo com as mesmas chaves; agora registra um
  pagamento do saldo e fecha pelo mesmo caminho.

### Impressão térmica (80 mm e 58 mm)
- **Pré-conta** (qualquer um que vê as mesas, inclusive o Garçom): itens agrupados, consumo, desconto, taxa, total, pago,
  saldo e a divisão sugerida.
- **Fechamento** (comanda fechada): totais, pagamentos ativos e, se houver, o saldo não recebido com o motivo.
- **Comprovante de pagamento**: valor, forma, divisão, recebido/troco, quem recebeu e saldo depois; "ESTORNADO" quando for o caso.
- Bobina escolhida na hora (80/58 mm), começando pela configuração de impressão da loja. Todos dizem
  **"Não é documento fiscal"**.

### Quem faz o quê (fase 2)
| Ação | Garçom | Atendente | Gerente / Proprietário | Cozinha |
|---|---|---|---|---|
| Ver consumo, taxa, total, pago e saldo; imprimir pré-conta | sim | sim | sim | não |
| Ver a lista de pagamentos | não | não | sim | não |
| Registrar pagamento, desconto, taxa da conta, estorno, fechar (com ou sem saldo) | não | não | sim | não |
| Configurar a taxa de serviço da loja | não | não | sim | não |
| Financeiro | não | conforme o papel | conforme o papel | não |

Nenhum papel ganhou permissão nova: tudo usa `tables.view` (ver) e `tables.manage` (receber e fechar), que já existiam.
O Garçom continua sem Financeiro e sem contato de clientes; `table_bill` nunca devolve telefone.

### Linha do tempo (novos eventos)
Pagamento (valor, forma, divisão, troco), pagamento estornado (com motivo), desconto (com motivo), taxa de serviço
alterada e fechada com saldo (com motivo), além de "conta fechada".

### Banco (0044, aditiva)
Ver `docs/DATABASE_SCHEMA.md`. Resumo:
- Tabela nova `table_billing_settings` (taxa por loja, desligada por padrão) e `table_payments` / `table_payment_items`,
  com RLS desde a criação (pagamentos só para `tables.manage`).
- `table_sessions` + `discount_amount`, `discount_reason`, `discount_by`, `discount_at`, `service_fee_pct`,
  `service_fee_amount`, `paid_amount`, `close_reason`. `financial_transactions` + `table_payment_id` (único).
- Check de `table_session_events.kind` ampliado com os 5 eventos novos.
- Funções novas: `table_bill`, `add_table_payment`, `refund_table_payment`, `set_table_discount`,
  `set_table_service_fee`, `settle_table`, `save_table_billing_settings`. Substituídas: `close_table` (mesmas chaves) e
  `private.order_payment_to_finance` (idêntica, exceto o desvio dentro do fechamento). Nenhuma extensão nova.

### Testes
- `supabase/tests/99_table_billing.sql` (88 asserções): aditiva, privilégios, Garçom/Atendente/Cozinha negados, taxa
  desligada por padrão, desconto, divisão igual e por itens, receita única por pagamento, estorno, troco, fechamento
  quitado, com saldo e motivo, fechamento rápido (`close_table`), rodada paga fora sem duplicar, balcão inalterado,
  rodada na cozinha, isolamento, BASIC e visitante. `99_comandas.sql` atualizado para a regra nova do Financeiro.
- `src/lib/tableBill.test.ts` (19 testes): valores, divisão, itens, troco, validações, textos e os três papéis impressos.
- `scripts/e2e-conta.mjs` (49 verificações, só Supabase local): taxa da loja; Garçom no celular (pré-conta e saldo,
  servidor recusa pagamento/desconto/fechar); dono no celular (desconto com motivo, divisão igual, estorno, por itens,
  comprovante em 58 mm, dinheiro com troco, fechar); taxa retirada de uma conta; fechar com saldo e motivo; Financeiro
  (uma receita por pagamento, estornada cancelada, nenhuma por rodada); isolamento.
- `scripts/e2e-comandas.mjs` e `scripts/e2e-tables.mjs` ajustados para a regra nova (uma receita por pagamento).

### Limitações da fase 2
- Pagamentos são registro manual; nenhuma maquininha, PIX automático ou conciliação bancária.
- Estorno só com a comanda aberta (conta fechada não é reaberta).
- Comprovantes não são documento fiscal (sem NFC-e).
- Transferir/editar itens: feito na fase 3 (abaixo).

## Transferências e correções (fase 3, migração 0045)

Status: **publicado em 20/12/2026** (migração 0045 em produção; `main` em `20f2315`).

### Trocar a comanda de lugar ("Trocar de mesa")
- Leva a comanda inteira — rodadas, pagamentos, desconto, taxa e histórico — para uma **mesa livre** ou para um
  **número de comanda livre** (reaproveita o cartão ou cria "Comanda NN", com a mesma trava do "Nova comanda").
- Motivo opcional (3 a 200 letras); fica na linha do tempo junto com origem e destino.
- Destino ocupado é recusado: para juntar duas mesas, use "Mover itens". A mesa de destino perde o status manual
  (reservada/limpeza) e a de origem fica livre. `transfer_table` (fase 1) continua existindo, igual.

### Mover itens ("Mais ações → Mover itens")
- Escolhe os itens (e a quantidade de cada) e o destino: **comanda aberta**, **mesa livre** (a mesa é aberta) ou
  **número de comanda**. Motivo opcional.
- Rodada levada inteira muda de comanda (mesmo pedido, mesmo número). Parte de uma rodada vira uma **rodada nova no
  destino**, com o mesmo status na cozinha (não volta para a fila nem é reimpressa) e a nota "Itens transferidos de …".
- Só itens de rodadas **não pagas**; a quantidade já paga numa divisão por itens fica na comanda de origem.
- A conta de origem nunca fica menor que o já pago (senão: "Estorne um pagamento antes").

### Corrigir itens ("Mais ações → Corrigir itens")
- Diminui a quantidade ou remove um item, com **motivo obrigatório**. Aumentar = lançar rodada nova.
- Nunca abaixo do que já foi pago por itens; rodada paga ou cancelada não muda.
- Remover o **único item** de uma rodada cancela a rodada (com o motivo no histórico do pedido).

### Estoque, Financeiro e concorrência
- **Estoque:** só onde já houve baixa (rodada confirmada em loja com controle de estoque). Mover parte de uma rodada
  passa a baixa da origem para o destino; corrigir devolve a diferença; cancelar a rodada devolve o resto pela regra que
  já existia. O total baixado sempre bate com o que ficou nas comandas.
- **Financeiro:** nada é gravado. Só rodadas não pagas mudam, e a receita continua nascendo uma vez por pagamento
  (fase 2) — nada é duplicado.
- **Concorrência:** comanda, pedidos e itens travados com `FOR UPDATE` (origem e destino em ordem fixa); cartões de
  comanda com o mesmo `pg_advisory_xact_lock` do `open_tab`. Duas pessoas mexendo na mesma comanda esperam uma a outra
  e a segunda vê o estado já atualizado.

### Quem faz o quê (fase 3)
| Ação | Garçom | Atendente | Gerente / Proprietário | Cozinha |
|---|---|---|---|---|
| Trocar a comanda de mesa/comanda | não | não | sim | não |
| Mover itens | não | não | sim | não |
| Corrigir ou remover itens | não | não | sim | não |
| Trocar o responsável (já existia) | não | não | sim | não |

Tudo com `tables.manage`, que já existia. Nenhuma permissão nova; o Garçom continua sem Financeiro e sem contato de clientes.

### Linha do tempo (novos eventos)
"Trocada de X para Y · motivo", "Itens enviados para Y: 2x Água · motivo", "Itens recebidos de X: …",
"Chopp corrigido de 3 para 2 (rodada #12) · −R$ 10,00 · motivo", "Porção removido (rodada #12) · …" e
"Rodada #9 cancelada (2x Chopp) · …", sempre com quem fez e a hora.

### Banco (0045, aditiva)
- Sem tabela, coluna, permissão, recurso de plano ou extensão nova.
- Check de `table_session_events.kind` ampliado: `items_moved_out`, `items_moved_in`, `item_corrected`, `item_removed`,
  `round_cancelled`.
- Funções públicas novas: `transfer_session`, `move_table_items`, `correct_table_item`. Privadas novas: `tab_for_number`,
  `transfer_target`, `reason_or_null`, `item_paid_quantity`, `recalc_order_totals`, `assert_bill_not_overpaid`,
  `order_stock_shift`.
- Substituídas: `private.table_session_log` (igual, mais o motivo da troca de mesa) e `private.table_round_log` (igual,
  mas não registra "rodada lançada" para a rodada criada por uma transferência).

### Testes
- `supabase/tests/99_table_transfers.sql` (88 asserções): aditiva, privilégios, Garçom/Atendente/Cozinha negados, outra
  loja (P0002), troca para mesa e para comanda (nova e reaproveitada), destino ocupado/desativado/igual, motivo, mover
  rodada inteira e parte (status, notas, valores), para comanda aberta, mesa livre, mesa ocupada e número de comanda,
  item pago que não sai, guarda de saldo, correção e remoção (com e sem motivo, rodada cancelada, histórico do pedido),
  estoque coerente em todos os passos, Financeiro sem receita nova, comanda fechada, travas e outras lojas intactas.
- `src/lib/tableTransfer.test.ts` (11 testes): destinos, número de comanda, motivo, itens movíveis/corrigíveis, prévia
  da guarda de saldo e textos da linha do tempo.
- `scripts/e2e-transferencias.mjs` (39 verificações, só Supabase local, loja MASTER com estoque): Garçom no celular
  (sem ações; servidor recusa), dono no celular troca de mesa com motivo, dono no computador move a rodada inteira para
  uma mesa livre e 1 de 4 chopes para a Comanda 15, correção e remoção com motivo, item pago que não sai, estoque,
  Financeiro, histórico na tela, isolamento e encerramento de todas as comandas.

### Limitações da fase 3
- Não junta duas comandas abertas numa só de uma vez (mover os itens resolve; a comanda vazia pode ser liberada).
- Itens de rodada paga (fechamento rápido antigo) não mudam; estorne antes, se a comanda ainda estiver aberta.
- Corrigir só diminui; aumento é sempre uma rodada nova (vai para a cozinha).

## Cozinha e impressão (fase 4, migração 0046)

Status: **pronta no branch `feat/comandas-cozinha`**, validada localmente; **não publicada** (sem merge em `main`, sem
migração em produção) até aprovação.

### Entregue ao cliente (por rodada)
- Na comanda, cada rodada **pronta** mostra **Entregue ao cliente** (antes "Marcar como servida"; mesma função
  `serve_table_round`, mesma regra: só rodada pronta vira entregue, e só uma vez).
- A entrega entra na **linha do tempo** ("Rodada 2 (#57) entregue ao cliente", com quem marcou e a hora) e aparece na
  própria rodada: "Entregue ao cliente às 14:32 · Garçom Téo". Vale também para quem marca pela fila de Pedidos.
- O fechamento da conta continua entregando as rodadas prontas sozinho; isso **não** gera um evento por rodada (o
  "Conta fechada" já registra), e a rodada mostra "Entregue no fechamento da conta às …".
- Quem marca: Garçom, Atendente, Gerente e Proprietário (`tables.create`, como antes). A Cozinha continua marcando
  "Pronto" na fila dela e não marca entrega ao cliente.

### Impressão incremental para a cozinha
- A comanda mostra um aviso **"N rodadas novas sem impressão"** com **Imprimir itens novos**: só as rodadas ainda não
  impressas vão para o papel, **nunca os itens de rodadas anteriores**. Depois de imprimir, o aviso some e a rodada mostra
  "Impressa às 14:30 · Garçom Téo".
- O servidor decide o que é novo e grava a impressão de forma atômica (`kitchen_print_rounds` trava a comanda): dois
  aparelhos tocando ao mesmo tempo não imprimem a mesma rodada duas vezes.
- **Imprimir automaticamente ao enviar:** opção no "Lançar itens", guardada **neste aparelho** e **desligada por
  padrão**. Ligada, a rodada sai na impressora assim que é enviada.
- **Reimprimir** em cada rodada: sai marcada "*** REIMPRESSÃO ***" e não conta como rodada nova.
- Bobina **80 mm** (padrão da loja) ou **58 mm**, escolhida na hora; cópias conforme a configuração de impressão da loja.
- Rodada cancelada não é impressa. Parte de uma rodada já impressa que foi movida para outra comanda (fase 3) conta como
  impressa no destino; se a origem ainda não tinha sido impressa, a parte movida sai na próxima impressão do destino.
- Rodadas lançadas **antes** desta migração não aparecem como novas (já seguiram para a cozinha); dá para imprimi-las pelo
  "Imprimir" da rodada.

### O ticket
Um bloco por rodada (cada um corta numa página): nome da loja, **COZINHA**, **MESA 4** / **COMANDA 07** em destaque,
**RODADA 3 · Pedido #57**, hora do lançamento (fuso da loja), **Atendimento: <responsável>**, "Lançada por" (quando não é
o responsável), cliente pelo **primeiro nome**, pessoas, itens com quantidade, adicionais (com o grupo, quando conhecido)
e observações, observação da rodada e "Impresso às … por …". **Sem preços, telefone, sobrenome ou endereço.**

### Quem faz o quê (fase 4)
| Ação | Garçom | Atendente | Gerente / Proprietário | Cozinha |
|---|---|---|---|---|
| Ver se cada rodada foi impressa e entregue | sim | sim | sim | não |
| Imprimir itens novos, reimprimir, imprimir ao enviar | sim | sim | sim | não |
| Entregue ao cliente | sim | sim | sim | não |
| Pronto / Iniciar preparo (fila da cozinha, já existia) | não | conforme o papel | sim | sim |

Nenhuma permissão nova: imprimir e entregar usam `tables.create`, ver usa `tables.view`. Garçom continua sem Financeiro e
sem contato de clientes (o ticket não leva telefone).

### Banco (0046, aditiva)
- Tabela nova `table_round_prints` (uma linha por rodada impressa: `kind` `printed`/`moved`, quem e quando), RLS por loja
  (leitura com `tables.view`), sem INSERT/UPDATE/DELETE pelo painel; só as funções gravam.
- Check de `table_session_events.kind` ampliado: `round_served`, `kitchen_printed`.
- Funções públicas novas: `kitchen_print_rounds(p_session, p_orders)` e `round_service_state(p_session)`.
- Privadas novas: `round_seq`, `staff_name`, `kitchen_print_since` (momento da migração), gatilhos
  `table_round_served_log` (entrega na linha do tempo) e `table_round_moved_print` (parte movida herda a impressão).
- Nada existente foi substituído: `serve_table_round`, `update_order_status`, `add_table_round`, `settle_table` e a fila
  da cozinha (`kitchen_queue`) continuam iguais. Sem extensões novas.

### Testes
- `supabase/tests/99_kitchen_print.sql` (60 asserções): aditiva, privilégios, RLS, impressão incremental, nada novo,
  reimpressão, rodada cancelada, rodadas antigas, entrega (regra de status igual, quem marcou, Cozinha negada), Atendente,
  isolamento entre lojas, parte movida (já impressa e não impressa), comanda numerada, fechamento sem evento por rodada,
  comanda fechada, ticket sem telefone/sobrenome/preço e outras lojas intactas. `99_comandas.sql` passa a esperar o
  evento de entrega na linha do tempo.
- `src/lib/kitchenTicket.test.ts` (14 testes): destaque da mesa/comanda, rodada, responsável, quem lançou, itens,
  adicionais, sem preço, 80/58 mm, cópias, reimpressão, escape de HTML, textos de situação e da linha do tempo.
- `scripts/e2e-cozinha.mjs` (47 verificações, só Supabase local): garçom no celular imprime só os itens novos em 80 mm,
  liga a impressão automática (a rodada 2 sai sem a rodada 1), imprime a rodada 3 em 58 mm, reimprime a rodada 1 e marca
  "Entregue ao cliente"; dono no computador imprime a Comanda 07; Cozinha vê a fila e não imprime/entrega pela comanda;
  isolamento; Financeiro sem lançamento novo. `scripts/e2e-tables.mjs` usa o novo nome do botão.

### Limitações da fase 4
- Impressão pelo navegador (caixa de impressão do sistema), como o resto do ORDENA: sem envio direto para impressora de
  rede (ESC/POS) nem roteamento por setor (bar × cozinha).
- Correção ou remoção de item depois de impresso não gera um "ticket de cancelamento"; a linha do tempo registra.
- A tela da Cozinha não imprime; a impressão sai do aparelho de quem atende.

