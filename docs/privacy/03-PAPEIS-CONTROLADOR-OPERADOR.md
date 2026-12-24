# 03. Papéis: controlador e operador

| Tratamento | Controlador | Operador | Suboperadores |
|---|---|---|---|
| Conta do lojista e da equipe, cobrança, segurança, auditoria, aceites | **ORDENA** | — | Supabase, Vercel, Mercado Pago, SMTP |
| Pedidos, clientes, CRM, reservas, comandas, entregas, contas a pagar da loja | **Estabelecimento** | **ORDENA** | Supabase, Vercel |
| Análise de uso (se ligada) | ORDENA | — | PostHog |
| Atendimento NEXA (futuro) | Estabelecimento | ORDENA | Meta, Google, Supabase |
| Mensagem `wa.me` enviada pelo cliente | Estabelecimento (ao receber) | — | Meta (sob termos próprios do usuário) |

## Consequências práticas
- **Como operador**, o ORDENA só trata os dados dos clientes finais para prestar o serviço à loja, segue as instruções dela
  (o contrato e as configurações do painel), não usa esses dados para fins próprios e ajuda a loja a atender os titulares
  e a responder a incidentes (art. 39). Isso fica escrito no **Anexo de Proteção de Dados** (`docs/legal/07`).
- **A loja continua responsável** por informar seus clientes, ter base legal para marketing, atender os pedidos dos
  titulares (o painel oferece correção e `erase_customer`) e por suas obrigações de consumo. Nenhum documento afirma o contrário.
- **Administradores da plataforma não leem** pedidos, clientes nem endereços de lojas reais (regra já testada no banco).
- **Identificação do controlador:** os documentos trazem `[PENDENTE: razão social, CNPJ, endereço]`. Sem CNPJ, quem
  responde como controlador é a pessoa física titular do negócio. **Decisão empresarial e contábil, não inventada aqui.**
- **Encarregado (DPO):** canal `suporte@ordenaapp.com.br`. A Resolução CD/ANPD nº 2/2022 dispensa agentes de pequeno porte
  de indicar encarregado, desde que mantenham um canal de comunicação; **confirmar o enquadramento** (pequeno porte e sem
  tratamento de alto risco). Com o NEXA (IA em larga escala com dados de clientes), o enquadramento pode mudar.
