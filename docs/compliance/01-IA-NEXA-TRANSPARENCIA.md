# Transparência no uso de IA (leitura de cardápio e NEXA)

Revisão do código. A leitura de cardápio está no `main`, em produção. O NEXA (Ondas 2 e 3) está no branch `origin/feat/nexa-wave-3`, **fora de produção**.

## 1. O que vai para a IA (Google Gemini)
| Recurso | Enviado | Não enviado |
|---|---|---|
| Leitura de cardápio (`menu-import-extract`) | o arquivo PDF ou a imagem do cardápio enviado pela loja e as instruções de extração | dados de clientes, pedidos ou da conta |
| NEXA: texto (`nexa-ai-core`) | regras e nome da loja, cardápio, as últimas 12 mensagens (até 500 caracteres cada) e itens do pedido em montagem | **número de telefone** (a ferramenta `get_order_status` usa o telefone da conversa no servidor, e o modelo nunca o vê), senhas e dados de pagamento |
| NEXA: áudio e imagem | o arquivo enviado pelo cliente, para transcrição ou descrição | — |

Proteções que já existem no código:
- a mensagem do cliente vai delimitada e tratada como dado (contra prompt injection);
- as ferramentas ficam numa lista fechada; o preço sai da tabela do banco, nunca do modelo;
- o modelo não escolhe loja nem telefone;
- há teto de gasto por loja e por plataforma (`private.ai_settings`).

## 2. Pontos que precisam de ação antes de lançar o NEXA
1. **Camada da API Gemini.** Pelos termos adicionais da Gemini API, na camada gratuita o Google pode usar o conteúdo para melhorar os produtos dele. **Confirme que a chave usada em produção pertence a um projeto com faturamento ativo** (camada paga), em que o conteúdo não é usado para isso. Até confirmar, os documentos dizem `[PENDENTE]`.
2. **Aviso ao cliente final.** A primeira resposta do NEXA deve deixar claro que é um **atendimento automático** e que a pessoa pode pedir para falar com alguém. Sugestão de texto padrão: "Olá! Sou o assistente virtual da {loja}. Se preferir falar com uma pessoa, é só pedir." O lojista pode editar a saudação, mas o aviso de que o atendimento é automático deve permanecer.
3. **Retenção.** Implementar o expurgo de `nexa_messages` e `nexa_conversations` (proposta: 90 dias) e a exclusão por número de WhatsApp.
4. **Nome do perfil do WhatsApp:** fica guardado, mas não precisa ir para o modelo. Manter assim.
5. **Transferência internacional:** o Gemini processa fora do Brasil. Isso consta na Política de Privacidade e no Anexo de Proteção de Dados.

## 3. Leitura de cardápio
- A loja **revisa** tudo antes de publicar; um validador impede a criação de itens ou preços que não estejam no arquivo.
- Arquivos ficam no bucket **privado** `tenant-imports`. [PENDENTE: definir a exclusão automática dos arquivos depois da importação; sugestão: 30 dias.]

## 4. Decisões automatizadas
Nenhum recurso toma decisão exclusivamente automatizada com efeito relevante sobre a pessoa. Preço, desconto, cancelamento e reembolso dependem de regras do sistema ou de uma pessoa. Se isso mudar, será preciso oferecer revisão (LGPD, art. 20).
