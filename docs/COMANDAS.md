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
| 1.5 Reservas de Mesa | Reserva por dia e horário no fuso da loja, horários e mesas livres, mesa automática ou escolhida, trava de conflito, Sentar (vira comanda), não veio, cancelar, link wa.me opcional | **Branch `feat/ordena-reservas`, validada localmente, não publicada** (migração 0043) |
| 2. Pagamento | Pagamentos parciais e com várias formas, divisão de conta, desconto, taxa de serviço (desligada por padrão, configurável por loja), pré-conta e comprovante, receita no Financeiro por pagamento | Planejada |
| 3. Itens e transferências | Transferir itens entre comandas, remover/editar itens com motivo, tudo na linha do tempo | Planejada |
| 4. Cozinha e impressão | "Entregue" por rodada, impressão só dos itens novos (80 mm / 58 mm) | Planejada |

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

### Fechar a conta (fase 1)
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
- Sem pagamento parcial, divisão de conta, desconto, taxa de serviço ou pré-conta (fase 2).
- Sem transferência de itens nem edição/remoção de item lançado (fase 3).
- Impressão continua por pedido/rodada como hoje (fase 4 imprime só os itens novos).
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
