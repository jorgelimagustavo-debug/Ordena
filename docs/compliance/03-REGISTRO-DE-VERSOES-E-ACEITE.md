# Registro de versões e aceite dos documentos

Implementado na migration **0054** (testada só no banco local; **não aplicada em produção**) e nas telas `/legal`, `/legal/:slug` e no aviso de aceite depois do login.

## 1. Modelo
- `legal_documents`: tipo, versão, título, público, status (`draft` → `published` → `superseded`), se pede aceite, **SHA-256 do texto**, resumo das mudanças, data de vigência, quem publicou e quando. Só **uma versão publicada por tipo**.
- `legal_acceptances`: documento, pessoa, contexto (`signup`, `first_login`, `update` ou `checkout`) e data. Uma linha por pessoa e versão. **Sem IP e sem navegador** (minimização).
- A 0054 semeia 7 rascunhos `0.1-rascunho`. **Nenhum é publicado**, então ninguém vê o aviso de aceite.

## 2. Como publicar uma versão (só com autorização do proprietário)
1. Revisar o texto em `docs/legal/NN-*.md`: preencher os `[PENDENTE]`, tirar a linha "RASCUNHO" e, se quiser, passar por uma validação jurídica pontual.
2. Gerar o hash do arquivo final: `sha256sum docs/legal/01-termos-de-uso.md`.
3. Fazer commit do texto final; o hash precisa bater com o arquivo publicado.
4. Como admin da plataforma, no SQL Editor ou por RPC autenticada:
   - nova versão: `select public.create_legal_draft('terms', '1.0', 'Termos de Uso', 'everyone', true);`
   - publicar: `select public.publish_legal_document('<id>', '<sha256>', '2027-02-01 00:00-03', 'Primeira versão');`
5. A versão anterior vira `superseded` e continua visível no histórico público. Quem já aceitou a anterior vê o aviso de aceite no próximo acesso.
6. Para mudanças relevantes, avisar por e-mail com antecedência (prazo `[PENDENTE]` nos Termos).

## 3. Pendências de tela
- **Cadastro** (`Auth.tsx`): a caixa "Li e aceito" ainda não grava o aceite. Depois da publicação, chamar `accept_legal_documents(ids, 'signup')` logo após criar a conta. Enquanto nada estiver publicado, não há o que gravar.
- A tela `/legal` lê os arquivos do repositório e mostra a faixa RASCUNHO. Quando houver versão publicada, trocar a faixa por "Versão X, vigente desde DD/MM" usando `legal_documents`.
- `/privacidade` e `/termos` continuam como estão até a publicação.

## 4. Como provar um aceite
`select d.kind, d.version, d.content_sha256, a.accepted_at, a.context from legal_acceptances a join legal_documents d on d.id = a.document_id where a.user_id = '<uid>';`
Junto com o arquivo do commit cujo SHA-256 bate, isso mostra **qual texto exato** a pessoa aceitou e quando.
