# Procedimento de resposta a incidentes

Base: LGPD, art. 48, e Resolução CD/ANPD nº 15/2024 (comunicação à ANPD e aos titulares em **até 3 dias úteis** a partir do conhecimento de que o incidente afetou dados pessoais e pode gerar risco ou dano relevante). Pensado para uma pessoa só, o proprietário.

## 1. O que é um incidente
Acesso indevido, vazamento, perda, alteração ou indisponibilidade de dados pessoais. Exemplos: uma chave vazada no GitHub; uma loja vendo dados de outra; e-mails enviados à pessoa errada; o banco fora do ar com perda de dados; uma conta de administrador invadida.

## 2. Primeira hora: conter
1. **Anotar** a hora em que você soube, quem avisou e o que se sabe. Isso inicia a contagem do prazo.
2. **Conter sem apagar evidências:**
   - chave vazada: girar na hora (Supabase → API Keys; Mercado Pago; Gemini; Meta);
   - conta invadida: trocar a senha, encerrar as sessões e retirar o papel de admin;
   - falha de código: desfazer o deploy (Vercel → Promote da versão anterior) ou desligar o recurso.
3. **Preservar** os registros: logs do Supabase (API, Auth e Postgres), logs da Vercel e `audit_logs`. Exportar cópias antes que expirem.
4. **Não** apagar dados, não alterar `audit_logs`, não desligar RLS.

## 3. Até 48 horas: avaliar
- Quais dados? Quantos titulares? Quais lojas?
- Há dados sensíveis, financeiros ou de menores? Os dados estavam protegidos (cifrados, por exemplo)?
- **Risco relevante?** Segundo a resolução, é quando o incidente pode afetar significativamente interesses e direitos fundamentais **e** envolve, por exemplo, dados sensíveis, dados de crianças, dados financeiros, dados de autenticação, dados protegidos por sigilo ou um grande volume de titulares.
- Registrar a avaliação, inclusive quando a conclusão for "sem risco relevante".

## 4. Até 3 dias úteis: comunicar, se houver risco relevante
- **Lojas afetadas** (o ORDENA é operador dos dados dos clientes delas): avisar **o quanto antes**, com o que se sabe, para que cada loja cumpra o próprio dever de comunicação.
- **ANPD:** pelo formulário de comunicação de incidente no site gov.br/anpd. Informar: natureza dos dados, titulares, medidas de segurança, riscos, motivo de eventual demora e medidas tomadas.
- **Titulares** (quando o ORDENA for controlador): e-mail claro, dizendo o que aconteceu, quais dados, o que fizemos e o que a pessoa pode fazer.
- Se faltar informação, comunicar o que já se sabe e complementar depois (a resolução permite).

## 5. Depois
- Corrigir a causa e escrever um teste automático que impeça a repetição.
- Registrar no **registro de incidentes** (planilha privada): data, descrição, dados, titulares, avaliação, comunicações e medidas. **Guardar por no mínimo 5 anos** (Resolução 15/2024).
- Revisar este procedimento.

## 6. Contatos para ter à mão
[PENDENTE: preencher numa cópia privada, fora do repositório]
- suporte do Supabase, da Vercel e do Mercado Pago;
- advogado de confiança para uma consulta pontual.
