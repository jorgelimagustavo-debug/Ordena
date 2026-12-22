# ORDENA AUTOPILOT® — Segurança e controle

> Situação: **planejamento aprovado; nada implementado.** Convenção: **[EXISTE]** / **[PARCIAL]** / **[CRIAR]**.
> Vale junto com `docs/SECURITY.md` e `docs/LGPD.md` (regras gerais do ORDENA).

## 1. Isolamento entre lojas

- Toda tabela nova do AUTOPILOT tem `tenant_id` obrigatório, **RLS ligada** e nenhuma escrita direta por `authenticated`
  (escrita só por funções `security definer` com `search_path = ''`), no mesmo padrão das tabelas do NEXA.
- Detectores recebem um `tenant_id` e só consultam linhas com esse `tenant_id`. Nenhuma consulta agregada entre lojas,
  exceto contadores técnicos do MASTER (sem dados de negócio).
- Chaves estrangeiras compostas `(tenant_id, id)` como no resto do schema (impede ligar sinal de uma loja a pedido de outra).
- Testes `test:db`: usuário de outra loja não lê, não aprova e não executa nada; ids de outra loja não abrem.

## 2. Planos e permissões (decisão fechada)

- Módulo/sinal/ação só existem para a loja se o **plano inclui o recurso de origem** (`feature_catalog`,
  `tenant_entitlements` [EXISTE]). Ex.: Estoque → `inventory_management`; Financeiro → `financial_management`;
  Despacho → `delivery_management`; Equipe → `employee_management`.
- Cada sinal guarda `required_permission`; a leitura confere `private.has_permission(tenant, permission)` [EXISTE].
- Perfis restritos continuam restritos: `waiter`, `kitchen` e `courier` (`base_role` [EXISTE]) **nunca** veem sinais
  financeiros, de equipe ou comerciais, nem dados de contato de clientes.
- O AUTOPILOT **nunca ultrapassa** as permissões de quem o usa: aprovar exige a permissão da ação; no Nível 4 vale a
  permissão do dono que configurou a política, revalidada a cada execução (se o dono perder a permissão, a política para).
- Downgrade de plano: módulos que saem do plano param de gerar sinais; **nada é apagado**.

## 3. Ações e autonomia

- **Catálogo fechado** de ações no código; nada de "ação genérica" com SQL ou nome de função vindo de dados.
- Toda ação executa pela **mesma função de negócio** que a tela usa, com as mesmas validações.
- **Nunca automáticas** (sempre aprovação explícita): movimentar dinheiro, apagar dados, cancelar pedido, falar com
  cliente, pausar a loja, mudar preço.
- **Idempotência:** chave única por ação/alvo/janela; reexecutar não duplica efeito.
- **Revalidação no momento da execução:** o estado do alvo é reconferido; se mudou, a ação vira `failed` com motivo.
- **Desfazer** registrado para ações reversíveis.
- **Botões de parada:** pausa por loja (`autopilot_settings`) e pausa global no MASTER — ambas param detectores e
  execuções imediatamente (o tick confere a cada lote).

## 4. Auditoria e rastreabilidade

- Toda ação grava `audit_logs` [EXISTE]: ator humano (aprovador ou dono da política), `action = 'autopilot.<kind>'`,
  antes/depois, `reason = 'autopilot:<action_id>'`.
- Todo sinal guarda a origem (`autopilot:<detector>@<versão>`) e a evidência usada.
- Aprovações e recusas ficam registradas com usuário e horário.

## 5. Instruções maliciosas (prompt injection)

- Texto vindo de clientes (observações do pedido, nome, endereço, mensagens do NEXA, notas de reserva) é **dado, nunca
  instrução**, e **não entra** no contexto da IA do AUTOPILOT (`AUTOPILOT_AI_AGENTS.md` §6).
- A IA não tem ferramentas de escrita; a saída é só texto validado. Mesmo uma saída manipulada não executa nada.
- Detectores não interpretam texto livre (só números, status, ids e datas).

## 6. Equipe e privacidade (LGPD)

- Indicadores **por setor, etapa e horário**, nunca por pessoa: sem ranking individual, sem tempo por funcionário, sem
  localização. `changed_by` em `order_status_history` não é usado para medir pessoas.
- Sinais não exibem telefone/endereço de cliente; links levam à tela que já aplica as regras de quem pode ver.
- Exclusão de cliente (LGPD, migration 0018 [EXISTE]): evidências guardam só ids; textos gerados não guardam dados pessoais.

## 7. Credenciais e custo

- Chaves de IA e de e-mail só como secrets das Edge Functions; nada no frontend nem no repositório.
- Cota por loja e teto global (decisão fechada); reserva antes de chamar; fallback silencioso.
- Limite de chamadas por loja/minuto para pedidos de explicação vindos da tela.

## 8. Falhas

- Um detector que falha não derruba os outros (cada detector em sub-bloco com captura de erro e registro).
- O tick tem tempo limite; não roda dentro da transação do pedido (o AUTOPILOT nunca impede um pedido de ser gravado).
- Fila (quando houver) com tentativas limitadas e dead letter, no modelo da `nexa_event_queue` [EXISTE].

## 9. Checklist de testes por onda

- RLS e privilégios (sem escrita direta; `anon` sem acesso).
- Outra loja: não lê, não aprova, não executa.
- Garçom/Cozinha/Entregador: sem sinais fora do escopo.
- Plano sem o recurso: módulo some; nada é apagado.
- Idempotência e revalidação de ações; pausa por loja e global.
- Nenhum dado pessoal no payload de IA; bundle limpo.
- morge e lojas reais intactas; nenhum dado fictício em produção.
