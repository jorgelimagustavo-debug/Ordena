# ORDENA® — Plano do projeto

SaaS multi-tenant para restaurantes, pizzarias, lanchonetes e deliveries: loja pública com pedido pelo WhatsApp,
painel operacional por função, CRM, entregas, financeiro e um painel MASTER que vende e controla os planos.

> Observação: o arquivo `ORDENA_MASTER_SPEC.md` citado na missão **não existia** no repositório. Este plano usa
> o texto da missão como especificação. Se o arquivo existir, envie-o para conferirmos as diferenças.

## Fases

| Fase | Escopo | Estado |
|---|---|---|
| 1. Fundação | Esquema multi-tenant, RLS, motor de planos/direitos/limites, papéis e permissões, auditoria, testes de segurança | Concluída e testada localmente (113 asserções) |
| 2. Operação | Cardápio, adicionais, combos, estoque, pedidos, cozinha, entregas, painel do entregador, tempo real | Banco testado; telas escritas e compiladas |
| 3. Loja pública | Vitrine mobile, carrinho, adicionais, combos, cupons, entrega/retirada, pedido gravado antes do WhatsApp, acompanhamento | Banco testado; telas escritas e compiladas |
| 4. Clientes e finanças | CRM com LGPD, segmentos, financeiro (vendas ≠ recebimentos), relatórios, análises | Banco testado; telas escritas e compiladas |
| 5. MASTER e simulador | Estabelecimentos, assinaturas, MRR, inadimplência, planos versionados, exceções, auditoria, simulador | Banco testado; telas escritas e compiladas |
| 6. Cobrança real | Mercado Pago (checkout + webhook), sandbox primeiro | Código pronto e verificado por tipo/teste unitário; **não validado no sandbox** (faltam credenciais) |
| 7. Implantação | Supabase de produção, Vercel, domínios, e-mail, monitoramento | **Pendente de ações do proprietário** (ver DEPLOYMENT.md) |

## Princípios
- O banco é a fonte da verdade: plano, permissão e limite são checados no Postgres (RLS + funções). O frontend só exibe.
- Plano e permissão são checagens separadas; a ação só acontece quando as duas passam.
- Nada de plano no código: preços, recursos e limites são dados versionados e editáveis pelo MASTER.
- Downgrade nunca apaga dados; só bloqueia criação acima do limite.
- Integração externa só é considerada ativa depois de validada de verdade.

## Riscos principais
1. **Projeto Supabase existente** ("Projeto 02") contém o protótipo *MJ Food Connect* com uma tabela `profiles` incompatível. Aplicar as migrations ali exige decisão do proprietário (projeto novo é o recomendado).
2. **Cobrança**: o webhook depende de `MP_WEBHOOK_SECRET` e do access token corretos; sem validação no sandbox a cobrança não deve ser ligada.
3. **WhatsApp v1** usa link `wa.me`: o pedido fica gravado, mas o envio depende do cliente tocar em "enviar".
4. **Testes locais** rodam em Postgres 16 com um shim do Supabase; o projeto remoto usa Postgres 17 + Auth/Storage/Realtime reais. É preciso repetir os testes num projeto de homologação.
5. Sem repositório GitHub conectado, o código só existe neste ambiente efêmero.

## Roadmap — Despacho em Lote (especificação oficial de 12/12/2026)
Referência completa (especificação, situação atual e plano): [`DESPACHO_EM_LOTE.md`](DESPACHO_EM_LOTE.md).

- **Objetivo:** agrupar vários pedidos de delivery prontos em uma saída (lote) com um entregador, sequência de paradas definida pela loja, conferência por código/QR e conclusão individual de cada pedido. Navegação só por apps externos (Google Maps, Waze); **sem GPS, rastreamento ou cálculo de distância** nesta versão.
- **Pré-requisito da especificação (concluído):** Garçom Mesa publicado, testado em produção, QA limpo e morge-check (ver PROGRESS).
- **Já em produção (main `1669568`):** etapa 1 (migração 0036, `delivery_runs`) e etapa 2 (montagem e ordenação da saída em Entregas, talão com código e QR, conferência e confirmação pelo entregador, folha da saída, avisos wa.me manuais, E2E `e2e-dispatch`).
- **Regras de negócio mantidas:** pedido nunca em dois lotes ativos; só pedidos de entrega Prontos; cada pedido mantém número, status e histórico; o despacho individual continua existindo; confirmação do lote é tudo ou nada.

| Etapa | Escopo | Estado |
|---|---|---|
| 1. Banco | `delivery_runs`, colunas em `deliveries`, funções da loja e do entregador, código Luhn | Em produção |
| 2. Telas e talão | Saídas em Entregas, conferência em Minhas entregas, QR próprio, folha, wa.me | Em produção |
| 3. Banco (0037, aditiva) | Código LOTE-0001, quem despachou, ocorrências por parada, eventos do lote, parcialmente concluído, troca de entregador, capacidade por loja | Aplicada em produção em 12/12/2026 (37 migrações; objetos antigos, morge e planos com os mesmos hashes) |
| 4. Central de Despacho | Página própria, filtros, sugestão por bairro, entregadores livres/ocupados, revisão, despacho pela loja | Publicada em 12/12/2026 com a 0037 (main `cfdf328`); bateria em produção sem falha, despacho 125/125 |
| 5. Minhas rotas | Lotes do entregador, Google Maps / Waze / Copiar endereço, motivos de ocorrência | Publicada (main `5f70d4f`, 15/12/2026; `e2e-routes` 53/53 em produção; sem migração) |
| 6. Avisos e histórico | Registro de avisos sem duplicidade, histórico com filtros e indicadores reais | Planejada |
| 7. Fechamento | PIN e leitor embutido (se aprovados), E2E cobrindo os 25 testes, publicação | Planejada |

- **Limitações da 1ª versão:** sem GPS, rastreamento, rota otimizada, previsão de chegada, mapa próprio ou envio automático de WhatsApp sem a API oficial validada.
- **Evoluções futuras (fora do escopo):** rastreamento, distância, otimização de rotas, previsão de chegada, mapa próprio, multiparadas no app de mapas, WhatsApp pela API oficial.

## ORDENA Comandas (fase 1 publicada em 19/12/2026; fase 1.5 publicada em 20/12/2026)
Comandas numeradas e mesas no mesmo sistema do Garçom Mesa, em todos os planos (`order_management`). Detalhes em [`COMANDAS.md`](COMANDAS.md).

| Fase | Escopo | Estado |
|---|---|---|
| 1. Comandas e mesas | Comanda numerada, mesa com cliente/responsável, status, setores, pedir a conta, linha do tempo, histórico, papel Garçom (migração 0042) | Publicada em 19/12/2026 |
| 1.5 Reservas de Mesa | Reserva por dia e horário no fuso da loja, horários e mesas livres, trava de conflito, Sentar, não veio, wa.me opcional (migração 0043) | Publicada em 20/12/2026 |
| 2. Conta e pagamento | Parcial, várias formas, divisão, desconto com motivo, taxa de serviço (desligada por padrão), estorno, pré-conta/fechamento/comprovante 80 e 58 mm, receita por pagamento (migração 0044) | Pronta no branch `feat/comandas-pagamento`, aguardando aprovação |
| 3. Itens | Transferir itens, remover/editar com motivo | Planejada |
| 4. Cozinha e impressão | Entregue por rodada, imprimir só itens novos | Planejada |

## CONNECT CRM (branch `feat/connect-crm`, ainda não publicado)
Módulo de relacionamento dentro do painel da loja, liberado só nos planos **PRO e MASTER** (recurso `crm`, que já existia; nenhum plano ou preço mudou). Detalhes em [`CONNECT_CRM.md`](CONNECT_CRM.md).

| Parte | Estado |
|---|---|
| Migração 0038 (aditiva): `crm_campaigns`, `crm_settings`, `customers.birth_date`, colunas em `customer_interactions`, 4 permissões e funções `crm_*` | Aplicada e testada só no Supabase local; produção aguarda aprovação |
| 9 seções: Visão geral, Clientes, Segmentos, Recuperação, Campanhas, Aniversariantes, Clientes VIP, Relatórios, Configurações (mais o perfil do cliente) | Pronto no branch |
| Testes: unitários (`crm.test.ts`) e E2E `e2e-crm.mjs` (local) | Passando |

- **Próximos passos:**
  - opt-in de marketing no checkout da vitrine;
  - fusão de clientes duplicados;
  - cupom exclusivo por cliente (exige mudar a validação do checkout, com aprovação);
  - envio pela WhatsApp Business Platform oficial depois de validado.
