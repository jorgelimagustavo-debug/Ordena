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
