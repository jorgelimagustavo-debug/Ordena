# Revisão de RLS e permissões

Feita em 24/12/2026 com **consultas somente de leitura** ao projeto de produção `rwxxbsijionspnocilat`, mais a bateria local `npm run test:db`. Nada foi alterado em produção.

## 1. Resultado geral
**A base está sólida.** Encontrei uma lacuna de dados pessoais, já corrigida na migration 0054, e um ajuste de configuração que depende da sua autorização. Não encontrei vazamento entre lojas.

| Verificação | Resultado |
|---|---|
| RLS ligada | **81 de 81** tabelas do schema `public` |
| Tabelas com RLS e sem política (ninguém lê pela API) | `directory_hidden`, `nexa_event_queue`, `tenant_order_counters` e `private.staff_invites`, de propósito |
| Políticas `using (true)` | só catálogos sem dados pessoais: `feature_catalog` (anon e authenticated); `nexa_settings`, `permissions`, `reserved_slugs` e `role_templates` (só authenticated) |
| Planos públicos | filtrados por `is_active`, `is_public` e `published` |
| Funções `security definer` | todas com `search_path = ''` e checagem por `private.require_can`, `has_permission`, `is_platform_admin` ou `is_tenant_member` |
| Funções que `anon` pode chamar (7) | `check_slug_available`, `get_order_public`, `get_storefront`, `list_public_stores`, `mark_whatsapp_opened`, `place_order` e `quote_order`: todas são o fluxo público da vitrine e devolvem só o necessário |
| Avisos "authenticated pode executar" (165) | esperados: cada função confere a permissão por dentro e os testes cobrem isso |
| Chave `service_role` | só nas Edge Functions; nunca no frontend nem no repositório |
| Bateria local | **1.856 asserções** em 27 arquivos, incluindo isolamento entre lojas, papéis e planos |

## 2. Armazenamento (Storage)
- `tenant-imports`: **privado**, 10 MB, PDF/JPEG/PNG/WebP; leitura e escrita só na pasta da própria loja, com a permissão `products.create`.
- `tenant-public`: **público** (fotos do cardápio e logotipo), 5 MB, só imagens; gravar e listar exige `products.edit` ou `settings`, na pasta da própria loja.
- Risco residual: uma imagem pública pode conter dados pessoais se o lojista subir algo errado. Para isso basta orientar o lojista.

## 3. Achados e o que fazer
| # | Achado | Gravidade | Situação |
|---|---|---|---|
| 1 | `erase_customer` não anonimizava **reservas** (`table_reservations`) nem **comandas** (`table_sessions`), que surgiram depois da função | Média (pedido LGPD atendido pela metade) | **Corrigido na 0054** (testado localmente, ainda não aplicado em produção) |
| 2 | **Proteção contra senhas vazadas** desligada no Supabase Auth | Média | Ativar em Auth → Attack Protection. **Precisa da sua autorização** |
| 3 | `audit_logs` sem prazo de guarda | Baixa | Decidir o prazo (sugestão: 5 anos) e criar uma limpeza agendada |
| 4 | Auditoria não registra alterações em `customers` e `orders` | Baixa | Proposital, para não duplicar dado pessoal. A exclusão LGPD já fica registrada, só com contagens |
| 5 | CSP só em modo relatório (Report-Only) | Baixa | Mudar para modo bloqueante depois de 1 a 2 semanas sem violações |
| 6 | Administradores da plataforma sem verificação em duas etapas obrigatória | Média | Ativar MFA no Supabase Auth para contas `platform_admins` |
| 7 | NEXA (branch, fora de produção) sem expurgo de mensagens | Média, antes de lançar o NEXA | Implementar retenção (proposta: 90 dias) antes do merge |

## 4. Tabelas novas da 0054
- `legal_documents`: visitantes leem só versões publicadas ou substituídas; o admin da plataforma lê também os rascunhos. **Ninguém grava direto**: só as funções `create_legal_draft` e `publish_legal_document`, restritas ao admin da plataforma.
- `legal_acceptances`: cada pessoa lê só os próprios aceites; o admin lê todos; `anon` não lê nada. Ninguém grava direto: só `accept_legal_documents`, que é idempotente. **Não guarda IP nem navegador**, porque a versão, a data e a conta bastam como prova.

## 5. Como repetir esta revisão
1. `npm run test:db` (banco local descartável).
2. No painel do Supabase: Advisors → Security.
3. Consulta de RLS: `select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity;` deve voltar vazia.
