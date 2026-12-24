# Documentos legais do ORDENA — RASCUNHOS

**Status: RASCUNHO v0.1. Nada aqui está vigente.** Os textos em vigor continuam sendo `/privacidade` e `/termos` (`src/pages/public/Legal.tsx`).

Regras seguidas:
- não inventa razão social, CNPJ, endereço ou identificação fiscal (campos `[PENDENTE]`);
- não afirma certificações nem conformidade total com a LGPD;
- não retira direitos legais de usuários nem de consumidores;
- não isenta o estabelecimento das suas responsabilidades;
- não foi validado por advogado.

| Arquivo | Tipo (`legal_documents.kind`) | Público | Pede aceite |
|---|---|---|---|
| 01-termos-de-uso.md | terms | todos | sim |
| 02-politica-de-privacidade.md | privacy | todos | sim (ciência) |
| 03-contrato-de-licenca-saas.md | saas_license | lojistas | sim |
| 04-politica-de-cancelamento.md | cancellation | lojistas | não (integra o contrato) |
| 05-politica-de-cookies.md | cookies | todos | não |
| 06-politica-de-seguranca.md | security | todos | não |
| 07-anexo-protecao-de-dados.md | dpa | lojistas | sim |

Os arquivos aparecem em `/legal` com a faixa "RASCUNHO — em revisão, não vigente".
Para publicar uma versão, siga `docs/compliance/03-REGISTRO-DE-VERSOES-E-ACEITE.md`, que só deve ser usado com autorização expressa do proprietário.

Para achar o que falta decidir: `grep -n "PENDENTE" docs/legal/*.md`.
