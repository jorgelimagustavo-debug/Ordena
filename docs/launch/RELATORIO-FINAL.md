# Relatório final: preparação para lançamento público

Branch `feat/lancamento-conformidade`, criado a partir do `main`. **Nada foi publicado, nenhuma cobrança foi ativada e nada foi aplicado em produção.** Em produção, só fiz consultas de leitura.

> Este trabalho é técnico. Não substitui uma análise jurídica e **não declara conformidade total com a LGPD**.

## 1. O que foi implementado
**Auditoria e documentação**
- `docs/privacy/01-INVENTARIO-DE-DADOS.md`: 17 fluxos de dados pessoais com finalidade, base legal, papel e retenção.
- `docs/privacy/02-MAPA-DE-FLUXOS.md`: fluxos entre ORDENA, Supabase, Vercel, Mercado Pago, Gemini, e-mail e Meta.
- `docs/privacy/03-PAPEIS-CONTROLADOR-OPERADOR.md`: o ORDENA é controlador dos dados da conta e operador dos dados dos clientes das lojas.
- `docs/privacy/04-DIREITOS-DO-TITULAR.md`: procedimento com prazo de 15 dias.
- `docs/security/01-REVISAO-RLS-E-PERMISSOES.md`: RLS em 81 de 81 tabelas, sem vazamento entre lojas e 7 achados.
- `docs/security/02-RESPOSTA-A-INCIDENTES.md`: procedimento com o prazo de 3 dias úteis da Resolução 15/2024.
- `docs/compliance/01` (IA e NEXA), `02` (pagamentos) e `03` (versões e aceite).
- `docs/launch/CHECKLIST-PUBLICACAO.md`: checklist e testes de segurança.

**Rascunhos dos 7 documentos** em `docs/legal/`, todos marcados "RASCUNHO v0.1 — não vigente":
- Termos de Uso; Política de Privacidade; Contrato de Licença SaaS; Política de Cancelamento; Política de Cookies; Política de Segurança; Anexo de Proteção de Dados.
- Nenhum dado empresarial inventado (43 campos `[PENDENTE]`), nenhuma certificação afirmada e nenhuma cláusula que retire direitos ou isente o restaurante.

**Código** (testado; nada em produção)
- **Migration 0054:**
  - `erase_customer` passa a anonimizar também reservas e comandas (lacuna real encontrada);
  - tabelas `legal_documents` e `legal_acceptances`;
  - funções `pending_legal_documents`, `accept_legal_documents`, `create_legal_draft` e `publish_legal_document`;
  - 7 rascunhos semeados, nenhum publicado.
- **Telas:**
  - `/legal` e `/legal/:slug`, com a faixa RASCUNHO e um leitor de Markdown próprio, sem HTML cru;
  - `/privacidade/solicitar`, um formulário que só monta um e-mail e não grava nada;
  - aviso de aceite depois do login, que fica inativo enquanto nada for publicado e nunca bloqueia o painel por erro técnico.
- **Testes:**
  - `99_legal_acceptance.sql` com 31 asserções (anon não grava; rascunho invisível; só o admin publica; aceite idempotente; nova versão volta a pedir aceite; exclusão LGPD não afeta outra loja);
  - 16 testes vitest novos, incluindo a checagem automática de que os documentos não têm CNPJ, CPF, chaves nem afirmações proibidas.
- **Resultados:**
  - `test:db`: 1.856 asserções verdes;
  - `vitest`: 672 testes verdes;
  - `tsc`, `lint` (0 erros, nenhum aviso nos arquivos novos) e `build` passam;
  - verificação no navegador: 7 documentos renderizados, sem erros de JavaScript;
  - `/privacidade` e `/termos` continuam inalterados.

## 2. O que precisa de decisão empresarial (sua)
1. **Forma jurídica:** CNPJ (qual tipo) ou pessoa física, e os dados que vão nos documentos.
2. **Hospedagem comercial:** o Vercel Hobby proíbe uso comercial (Pro ou outra hospedagem).
3. **Plano anual:** o que acontece no cancelamento depois dos 7 dias.
4. **Arrependimento de 7 dias:** aplicar a todos os lojistas (recomendado) ou só a consumidores.
5. Prazos: aviso de mudança nos termos, guarda após o encerramento, auditoria (sugestão de 5 anos), mensagens do NEXA (sugestão de 90 dias) e arquivos de importação (sugestão de 30 dias).
6. Horário e prazo do suporte; se haverá meta de disponibilidade.
7. Renovação: continuar manual ou adotar cobrança recorrente.
8. Encarregado de dados ou enquadramento como agente de pequeno porte.
9. Preços definitivos dos planos.
10. Ativar a proteção contra senhas vazadas e o MFA (são cliques no painel, mas pedem a sua autorização).

## 3. O que depende de confirmação contábil
- Enquadramento tributário do SaaS e o regime adequado.
- Emissão de nota fiscal de serviço (município e código de serviço) e se ela pode ser automatizada.
- Prazo de guarda de documentos fiscais e de cobrança.
- Tratamento das devoluções por arrependimento e dos estornos.

## 4. O que depende de validação jurídica pontual
- Limitação de responsabilidade e teto de indenização no Contrato SaaS.
- Foro para estabelecimentos.
- Aplicação do art. 49 do CDC a lojistas (B2B) e a regra do plano anual.
- Cláusulas de transferência internacional por fornecedor (Resolução CD/ANPD nº 19/2024).
- Uma leitura geral dos 7 rascunhos antes da versão 1.0.

## 5. Riscos que impedem o lançamento público hoje
| # | Risco | Por que bloqueia |
|---|---|---|
| 1 | **Sem fornecedor identificado** (CNPJ ou CPF e endereço) | O CDC e o Decreto 7.962/2013 exigem identificação no comércio eletrônico; os contratos ficam sem parte |
| 2 | **Vercel Hobby** | Os termos da Vercel proíbem uso comercial nesse plano |
| 3 | **E-mail com erro** (Titan 535) | Confirmação de cadastro e redefinição de senha podem falhar |
| 4 | **Documentos não publicados e aceite não gravado** | Sem prova de qual versão cada lojista aceitou |
| 5 | **Nota fiscal indefinida** | Cobrar sem emitir nota gera risco fiscal |
| 6 | **Mercado Pago em sandbox** e sem conta do fornecedor | Não há como cobrar (proposital até a sua autorização) |
| 7 | **Correção do `erase_customer` fora de produção** | Um pedido de exclusão hoje deixa nome e telefone em reservas e comandas |
| 8 | Senhas vazadas e MFA desligados | Risco de invasão de contas, sobretudo as de administrador |

Antes de lançar o NEXA também é preciso resolver: retenção de mensagens, aviso de atendimento automático e camada paga do Gemini.

## 6. Próximos passos sugeridos
1. Você revisa este branch e os rascunhos.
2. Resolve os itens 1 e 2 do bloco empresarial (CNPJ e hospedagem) e consulta o contador.
3. Com a sua autorização: aplicar a 0054 em produção, ativar a proteção de senhas, fazer o merge no `main` e o deploy.
4. Depois, preencher os `[PENDENTE]`, fazer a validação jurídica, publicar a versão 1.0 e só então ativar a cobrança real.
