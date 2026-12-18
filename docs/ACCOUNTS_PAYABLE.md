# Contas a pagar

Módulo do painel da loja para despesas fixas (luz, água, aluguel, internet, fornecedores...) e pagamentos da equipe por cargo.
Disponível em **todos os planos** (BASIC, PRO e MASTER) pelo recurso `financial_management`, que já está ligado nos três planos.
Nenhum plano, preço ou direito mudou.

Tela: **Financeiro & Relatórios › Contas a pagar** (`/app/<loja>/contas-a-pagar`).

## Como funciona

### Despesas recorrentes
- Cada conta é uma **regra**:
  - categoria: energia, água, aluguel, internet, gás, telefone, fornecedor, impostos, manutenção ou outros;
  - descrição, fornecedor opcional e valor;
  - repetição: única, semanal, quinzenal, mensal ou anual;
  - primeiro vencimento, fim opcional e forma de pagamento.
- **Mensal:** vence no dia escolhido. O dia 31 vira o último dia nos meses mais curtos.
- **Anual:** mesmo dia e mês do primeiro vencimento. 29/02 vira 28/02 nos anos comuns.
- **Semanal ou quinzenal:** a cada 7 ou 14 dias a partir do primeiro vencimento.
- **Geração dos vencimentos:** o banco gera as contas dos **próximos 60 dias**. Isso acontece:
  - ao salvar a regra;
  - ao abrir a tela;
  - uma vez por dia pelo pg_cron, às 00:17 de Brasília (`ordena_payables_generate`).
- Os lembretes (menu e Início) só leem: `payables_reminders` é `stable` e vai por GET, então navegar pelo painel não grava nada.
- **Sem duplicar:** cada conta é única por regra e competência (índice único). Gerar de novo nunca cria outra.
- **Sem atrasadas antigas:** uma recorrência cadastrada hoje não cria contas antes da data de cadastro. A conta única pode ter data no passado e entra como atrasada.
- **Valor variável (luz, água):** a regra guarda uma estimativa. **Ajustar** muda o valor e o vencimento só daquela conta. A conta ajustada não é refeita quando a regra muda.
- **Editar a regra:** refaz só os vencimentos futuros, pendentes e não ajustados. As contas pagas, canceladas e atrasadas ficam como estão.
- **Pausar a regra:** os próximos vencimentos pendentes saem da lista. **Cancelar uma conta:** pula aquele mês e a regra continua.

### Pagamentos da equipe por cargo
- **Cargos de pagamento:** Entregador, Cozinheiro(a), Atendente, Gerente e Garçom.
  - O cargo só organiza os pagamentos. **Não é papel de acesso:** Garçom não cria login nem permissão.
- **Sem cadastro duplicado.** Quem recebe é escolhido entre:
  - um **membro da equipe** que já existe (sem o proprietário);
  - um **entregador cadastrado**;
  - só pelo nome, para quem não tem login nem cadastro de entregador.
- Cada membro e cada entregador tem no máximo um cadastro de pagamento. O entregador ligado ao login de um membro que já tem cadastro é recusado.
- O nome mostrado vem sempre do cadastro da equipe. O cadastro de pagamento não conta no limite de funcionários.
- Não guardamos CPF, documentos nem dados bancários.
- **Pagamentos:** cada pessoa pode ter um ou mais (salário, diária, comissão), com as mesmas repetições das despesas.
- **Desativar a pessoa:** os pagamentos dela são pausados e os vencimentos futuros pendentes saem. O que já foi pago continua.

### Baixa e reabertura
- **Pagar** (`payables_pay`) aceita o valor real e a forma de pagamento. Ela cria **uma** despesa **confirmada** em `financial_transactions`:
  - categoria da conta;
  - descrição com o nome de quem recebeu, no caso da equipe;
  - data de hoje no fuso da loja.
- O resumo do Financeiro passa a contar a despesa.
- **Reabrir** uma conta paga cancela a despesa ligada a ela. O lançamento continua no histórico, sem ser apagado, e a conta volta para pendente. Pagar de novo cria outra despesa.
- Pagar duas vezes é recusado.

### Lembretes (só dentro do app nesta v1)
Calculados no fuso da loja:
- **Menu:** número de contas que vencem hoje e atrasadas no item "Contas a pagar", com o texto para leitores de tela.
- **Início (Dashboard):** aviso "N contas atrasadas e N vencem hoje, somando R$ X", com quantos são pagamentos da equipe e o link para a tela.
- **Aviso do dia:** uma notificação ao abrir o painel, uma vez por loja e por dia.
- **Tela:** quadros "Atrasadas", "Vencem hoje", "Próximos vencimentos (60 dias)" e "Pagas e canceladas no mês", mais o resumo "Próximos 30 dias".
- Sem e-mail nem WhatsApp: o n8n continua desligado.

## Permissões
| Permissão | Ação | Quem recebe |
|---|---|---|
| `payables.view` | ver contas, pessoas e lembretes | proprietário (implícito) e Gerente |
| `payables.manage` | cadastrar e editar regras e pessoas, ajustar e cancelar contas | proprietário e Gerente |
| `payables.confirm` | dar baixa e reabrir | proprietário e Gerente |

- As permissões são separadas de `financial.*`. Isso permite, no futuro, tirar a folha de pagamento de um gerente sem tirar dele o Financeiro.
- Atendente, cozinha, entregador e papéis personalizados sem essas permissões são bloqueados no banco (funções e RLS), na rota e no menu.
- **Lojas existentes:** a migração deu as 3 permissões ao papel de sistema "gerente" das lojas reais. A **morge** e as lojas de teste (`is_test`, como a `teste-basic-d2b941`) ficaram de fora. As lojas novas recebem as permissões pelo modelo do gerente.

## Banco (migração 0040, aditiva)
- **Tabelas novas, com RLS desde a criação:** `payroll_payees`, `payable_rules` e `payables`.
  - Só política de leitura, com `payables.view`.
  - `authenticated` não tem INSERT, UPDATE nem DELETE; a escrita é só pelas funções.
  - FKs compostas `(tenant_id, id)` e auditoria (`audit_row`) nas três tabelas.
- **Funções públicas** (`security definer`, `search_path` vazio, sem acesso para `anon`):
  - `payables_overview` e `payables_reminders`;
  - `payables_save_rule` e `payables_save_payee`;
  - `payables_update_bill`, `payables_pay`, `payables_reopen` e `payables_cancel`.
- **Funções privadas:**
  - `tenant_today`, `payables_dates`;
  - `payables_generate`, `payables_generate_all`, `payables_drop_future`;
  - `payee_display_name`.
- **Erros:** PT404 (não encontrado), 22023 (validação) e 42501 (sem permissão).

## Testes
- `supabase/tests/99_accounts_payable.sql` (`npm run test:db`) cobre:
  - datas: dia 31, ano bissexto, semanal, quinzenal, anual e única;
  - geração idempotente e índice único;
  - sem atrasadas antes do cadastro;
  - lembretes;
  - os 5 cargos e o bloqueio de cadastro duplicado (membro, entregador e entregador ligado ao mesmo login);
  - baixa com uma despesa, baixa dupla recusada, reabertura que cancela a despesa;
  - ajuste preservado na edição da regra, cancelamento, pessoa desativada;
  - permissões: atendente, cozinha, entregador, outra loja e visitante bloqueados; `payables.*` separado de `financial.*`;
  - BASIC liberado, bloqueio sem o recurso, auditoria e outras lojas intactas.
- `src/lib/payables.test.ts` (vitest) testa as regras de data da prévia, os rótulos e os textos de lembrete.
- `scripts/e2e-payables.mjs` (E2E local, só lojas de QA e Supabase local) percorre a tela do gerente:
  - despesa recorrente, atrasada, número no menu e lembrete;
  - baixa e despesa no Financeiro, reabertura, ajuste e cancelamento;
  - equipe com Garçom, Entregador e Cozinheiro(a) sem login, e o bloqueio de duplicado;
  - aviso no Início;
  - atendente, outra loja e visitante bloqueados;
  - BASIC e celular sem rolagem lateral.

## Limites da v1
- Lembretes só no app: sem e-mail, WhatsApp ou push.
- Sem anexo de boleto ou comprovante, sem parcelamento e sem centro de custo.
- Contas avulsas são regras de repetição "única".
- A baixa lança a despesa com a data de hoje (regime de caixa). Não há data retroativa.
