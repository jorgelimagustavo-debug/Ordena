// Política de Privacidade (/privacidade) e Termos de Uso (/termos), em linguagem simples (LGPD, Lei 13.709/2018).
import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from '@/components/Logo'
import { LegalLinks, SUPPORT_EMAIL } from '@/components/LegalLinks'

const TERMS_UPDATED = '8 de dezembro de 2026'
const PRIVACY_UPDATED = '18 de dezembro de 2026'

function LegalLayout({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  useEffect(() => {
    const prev = document.title
    document.title = `${title} · ORDENA`
    window.scrollTo(0, 0)
    return () => { document.title = prev }
  }, [title])
  return (
    <div className="min-h-dvh bg-stone-50">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
          <Link to="/" aria-label="Página inicial do ORDENA"><Logo size="sm" /></Link>
          <nav aria-label="Documentos legais" className="flex gap-4 text-sm">
            <Link to="/privacidade" className="text-stone-700 underline-offset-2 hover:underline">Privacidade</Link>
            <Link to="/termos" className="text-stone-700 underline-offset-2 hover:underline">Termos</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10">
        <article className="legal space-y-4 text-[15px] leading-relaxed text-stone-700">
          <h1 className="text-2xl font-semibold text-ink">{title}</h1>
          <p className="text-sm text-stone-500">Última atualização: {updated}</p>
          {children}
        </article>
      </main>
      <LegalFooter className="border-t border-line" />
    </div>
  )
}

const H2 = ({ id, children }: { id?: string; children: ReactNode }) =>
  <h2 id={id} className="scroll-mt-6 pt-4 text-lg font-semibold text-ink">{children}</h2>
const UL = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-1.5 pl-5">{children}</ul>
const Mail = () => <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-ink underline">{SUPPORT_EMAIL}</a>

function LegalFooter({ className = '' }: { className?: string }) {
  return (
    <footer className={`mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-5 py-8 text-xs text-stone-500 ${className}`}>
      <span>© {new Date().getFullYear()} ORDENA · Contato: <Mail /></span>
      <LegalLinks />
    </footer>
  )
}

export function Privacy() {
  return (
    <LegalLayout title="Política de Privacidade" updated={PRIVACY_UPDATED}>
      <p>
        Esta política explica, de forma direta, quais dados pessoais o <strong>ORDENA</strong> trata, para quê, com quem
        compartilha e como você exerce seus direitos previstos na Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018).
      </p>

      <nav aria-label="Nesta página" className="rounded-card border border-line bg-white p-4 text-sm">
        <p className="font-medium text-ink">Nesta página</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li><a className="underline" href="#papeis">Quem é responsável pelos dados</a></li>
          <li><a className="underline" href="#dados">Quais dados coletamos</a></li>
          <li><a className="underline" href="#finalidades">Para que usamos e com qual base legal</a></li>
          <li><a className="underline" href="#operadores">Com quem compartilhamos</a></li>
          <li><a className="underline" href="#armazenamento">Armazenamento no navegador, cookies e integrações opcionais</a></li>
          <li><a className="underline" href="#retencao">Por quanto tempo guardamos</a></li>
          <li><a className="underline" href="#direitos">Seus direitos e como pedir exclusão ou correção</a></li>
          <li><a className="underline" href="#seguranca">Segurança</a></li>
          <li><a className="underline" href="#contato">Contato e alterações</a></li>
        </ol>
      </nav>

      <H2 id="papeis">1. Quem é responsável pelos dados</H2>
      <p>O ORDENA é uma plataforma usada por restaurantes e deliveries (os “estabelecimentos”) para receber e gerenciar pedidos. Por isso existem dois papéis:</p>
      <UL>
        <li><strong>Dados de quem usa o painel</strong> (donos e equipes dos estabelecimentos): o ORDENA é o <em>controlador</em>.</li>
        <li><strong>Dados de quem faz pedidos</strong> numa loja (clientes finais): o <em>estabelecimento</em> onde o pedido foi feito é o controlador, e o ORDENA atua como <em>operador</em>, tratando os dados em nome dele e conforme suas instruções.</li>
      </UL>

      <H2 id="dados">2. Quais dados coletamos</H2>
      <p><strong>Cadastro e acesso ao painel:</strong> nome, e-mail e senha (guardada apenas de forma cifrada pelo serviço de autenticação; nem a equipe do ORDENA consegue lê-la).</p>
      <p><strong>Configuração do estabelecimento:</strong> nome da loja, endereço público da loja, telefone/WhatsApp de contato, e-mail comercial, logotipo, cardápio e horários. São dados do negócio; o endereço e o cardápio ficam visíveis na vitrine pública. O número de WhatsApp da loja não é exibido na página: ele é usado só para montar o link de envio do pedido.</p>
      <p><strong>Equipe:</strong> nome e e-mail das pessoas convidadas e o cargo/permissões de cada uma.</p>
      <p><strong>Pedidos na vitrine (clientes finais):</strong> nome, WhatsApp, endereço de entrega (quando houver entrega), forma de pagamento, itens e observações. Não pedimos CPF, e-mail nem data de nascimento para fazer um pedido.</p>
      <p><strong>Cadastro de clientes da loja (CRM):</strong> o estabelecimento pode registrar histórico de pedidos, anotações e se o cliente autorizou contato de marketing — essa autorização fica desmarcada por padrão.</p>
      <p><strong>Assinatura do ORDENA:</strong> plano contratado e situação do pagamento. Os dados de cartão são digitados e tratados diretamente pelo Mercado Pago; o ORDENA não recebe nem guarda número de cartão.</p>
      <p><strong>Dados de uso do produto (só quando a análise de uso estiver ativa — veja a seção 5):</strong> as telas visitadas, com o endereço reduzido a um modelo (sem o nome da loja, o código do pedido, parâmetros ou identificadores), e alguns eventos (pedido feito, situação do pedido avançada, pessoa adicionada à equipe, conteúdo copiado) com uma lista fechada de informações técnicas: tipo de entrega, forma de pagamento, quantidade de itens, situação de/para, cargo e o identificador interno da loja. Para quem usa o painel, os eventos são ligados ao identificador interno da conta, nunca ao nome ou e-mail. Não são coletados nome, telefone, e-mail ou endereço, valores, itens, observações nem o que você digita, e pedimos à ferramenta que descarte o endereço IP.</p>
      <p><strong>Registros técnicos e de segurança:</strong> registros de acesso mantidos pelos nossos provedores de infraestrutura (como endereço IP, data e hora) e um histórico de ações administrativas no painel (auditoria).</p>

      <H2 id="finalidades">3. Para que usamos e com qual base legal</H2>
      <UL>
        <li><strong>Prestar o serviço contratado</strong> — criar sua conta, autenticar, operar a loja, registrar e entregar pedidos (execução de contrato, art. 7º, V).</li>
        <li><strong>Enviar e-mails necessários</strong> — confirmação de cadastro, redefinição de senha e avisos sobre a conta (execução de contrato).</li>
        <li><strong>Cobrar a assinatura</strong> e manter registros fiscais e contábeis (cumprimento de obrigação legal, art. 7º, II, e execução de contrato).</li>
        <li><strong>Segurança e prevenção a fraudes</strong>, incluindo trilha de auditoria (legítimo interesse, art. 7º, IX, e guarda de registros exigida pelo Marco Civil da Internet).</li>
        <li><strong>Melhorar o produto</strong> com estatísticas de uso (quais telas e funções são usadas e onde há dificuldade), somente quando a análise de uso estiver ativa (legítimo interesse, art. 7º, IX, com os dados minimizados descritos na seção 2, sem perfil de publicidade e com direito de oposição — veja a seção 5).</li>
        <li><strong>Automações operacionais da loja</strong>, como avisar o estabelecimento sobre um pedido novo, um pedido parado ou um convite da equipe, somente quando a integração estiver ativa (execução de contrato, art. 7º, V). Esses avisos não contêm dados pessoais de clientes nem da equipe.</li>
        <li><strong>Comunicação de marketing de um estabelecimento</strong> com seus clientes, somente com consentimento do cliente (art. 7º, I), que pode ser retirado a qualquer momento.</li>
      </UL>
      <p>Não vendemos dados pessoais, não usamos seus dados para publicidade de terceiros e não fazemos decisões automatizadas que afetem você.</p>

      <H2 id="operadores">4. Com quem compartilhamos</H2>
      <p>Usamos fornecedores que tratam dados apenas para operar o ORDENA:</p>
      <UL>
        <li><strong>Supabase</strong> — banco de dados, autenticação e armazenamento de imagens. Os dados ficam em servidores na região de São Paulo (Brasil).</li>
        <li><strong>Vercel</strong> — hospedagem do site e rede de entrega de conteúdo. As requisições ao site podem passar por servidores fora do Brasil (transferência internacional com base no art. 33 da LGPD e em cláusulas contratuais do fornecedor).</li>
        <li><strong>Resend</strong> — envio dos e-mails transacionais (confirmação de cadastro, redefinição de senha e avisos). Recebe o endereço de e-mail do destinatário e o conteúdo da mensagem; pode processar dados fora do Brasil.</li>
        <li><strong>Mercado Pago</strong> — pagamento da assinatura do ORDENA pelos estabelecimentos. Guardamos apenas o mínimo do pagamento (identificador, valor e situação).</li>
        <li><strong>WhatsApp (Meta)</strong> — quando um cliente toca em “Enviar pelo WhatsApp”, o resumo do pedido é aberto no aplicativo dele e enviado por ele ao estabelecimento. O ORDENA não envia nada ao WhatsApp por conta própria; o uso do WhatsApp segue a política da Meta.</li>
        <li><strong>PostHog</strong> (opcional, desligado por padrão) — análise de uso do produto. Recebe apenas os dados de uso descritos na seção 2. Os servidores ficam nos Estados Unidos ou na União Europeia, conforme a região configurada (transferência internacional com base no art. 33 da LGPD e em cláusulas contratuais do fornecedor).</li>
        <li><strong>n8n</strong> (opcional, desligado por padrão) — automações operacionais por <em>webhooks</em>. Quando ativado, os avisos partem dos servidores do ORDENA, nunca do seu navegador, assinados digitalmente (HMAC-SHA256) para que o destino confirme a origem, e levam só o mínimo: identificador interno do evento e do pedido, identificação da loja, tipo de entrega, forma de pagamento, quantidade de itens, situação (de/para), cargo e data e hora. Nunca são enviados nome, telefone, e-mail ou endereço de clientes ou da equipe, valores, observações, senhas, links de convite, tokens de acesso (inclusive o <code>#access_token</code>) ou o código de acompanhamento do pedido.</li>
      </UL>
      <p>Também podemos compartilhar dados quando houver ordem judicial ou obrigação legal.</p>

      <H2 id="armazenamento">5. Armazenamento no navegador, cookies e integrações opcionais</H2>
      <p>
        O ORDENA <strong>não usa cookies de publicidade nem de rastreamento entre sites</strong>.
        Usamos o armazenamento local do seu navegador para: manter você conectado ao painel; lembrar seu nome e
        WhatsApp na vitrine, para não precisar digitá-los a cada pedido; e controlar o intervalo entre reenvios de e-mail.
        Você pode apagar esses dados limpando os dados do site no seu navegador. A fonte do site é servida pelo próprio ORDENA, sem chamadas a serviços de terceiros.
      </p>
      <p>
        <strong>Integrações opcionais, desligadas por padrão.</strong> A análise de uso (PostHog) e as automações (n8n) só
        funcionam quando a operação do ORDENA as ativa na configuração do serviço; enquanto estiverem desligadas, nenhum dado é
        enviado a elas e nada delas é carregado no seu navegador.
      </p>
      <p>
        Quando a análise de uso estiver ativa, ela é carregada depois da página e guarda um identificador aleatório no
        armazenamento local do navegador. Ela não grava a tela, não captura cliques, textos ou campos automaticamente, não faz
        pesquisas nem carrega scripts extras, e respeita a opção “Não rastrear” (<em>Do Not Track</em>) do navegador. Você pode
        se opor a esse uso ativando essa opção, limpando os dados do site ou escrevendo para <Mail />.
      </p>
      <p>
        As automações rodam só nos nossos servidores e são acionadas por fatos da operação da loja (pedido feito, situação
        avançada, acesso da equipe criado), nunca de lojas de teste. O endereço e a chave secreta das automações ficam apenas nos servidores e nunca no site.
      </p>

      <H2 id="retencao">6. Por quanto tempo guardamos</H2>
      <UL>
        <li>Dados da conta e da loja: enquanto a conta estiver ativa. Mudar de plano ou cancelar a assinatura não apaga os dados da loja.</li>
        <li>Pedidos: pelo tempo necessário para a operação do estabelecimento e para obrigações fiscais e contábeis. Quando um cliente pede a exclusão, os pedidos são <em>anonimizados</em> (nome, telefone, endereço e observações são removidos; valores e itens permanecem).</li>
        <li>Registros de acesso: no mínimo 6 meses, como exige o Marco Civil da Internet.</li>
        <li>Dados de uso do produto (quando a análise estiver ativa): até 12 meses; depois são excluídos ou mantidos apenas em números agregados, sem identificação.</li>
        <li>Avisos de automação (quando ativa): o ORDENA não guarda cópia do conteúdo enviado; o registro técnico guarda só o tipo do evento e o resultado da entrega. No destino, os avisos seguem o mesmo limite de 12 meses.</li>
        <li>Depois desses prazos, os dados são excluídos ou anonimizados, salvo obrigação legal de guarda.</li>
      </UL>

      <H2 id="direitos">7. Seus direitos e como pedir exclusão ou correção</H2>
      <p>Pela LGPD (art. 18) você pode pedir: confirmação de que tratamos seus dados; acesso; <strong>correção</strong> de dados incompletos ou errados; anonimização, bloqueio ou <strong>exclusão</strong> de dados desnecessários ou tratados com consentimento; portabilidade; informação sobre compartilhamento; e revogação do consentimento.</p>
      <div className="rounded-card border border-line bg-white p-4">
        <p className="font-medium text-ink">Você fez um pedido em uma loja</p>
        <p className="mt-1">Fale primeiro com o estabelecimento (ele é o responsável pelos seus dados). Pelo painel do ORDENA a loja consegue corrigir seus dados e excluí-los: o cadastro é apagado e os pedidos são anonimizados. Se não conseguir resolver com a loja, escreva para <Mail /> informando o nome da loja e o telefone usado no pedido, e nós encaminharemos e acompanharemos o pedido.</p>
      </div>
      <div className="rounded-card border border-line bg-white p-4">
        <p className="font-medium text-ink">Você tem conta no painel (estabelecimento ou equipe)</p>
        <p className="mt-1">Os dados da loja podem ser corrigidos no próprio painel, em Configurações, e a senha pode ser trocada pela opção “Esqueci minha senha” na tela de entrada. Para corrigir nome ou e-mail da conta, excluir a conta ou fazer outros pedidos, escreva para <Mail /> a partir do e-mail cadastrado.</p>
      </div>
      <p>Responderemos em até 15 dias. Podemos pedir uma confirmação de identidade antes de atender, para proteger você. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD), em <a className="underline" href="https://www.gov.br/anpd" target="_blank" rel="noopener noreferrer">gov.br/anpd</a>.</p>

      <H2 id="seguranca">8. Segurança</H2>
      <UL>
        <li>Todo o tráfego usa conexão criptografada (HTTPS).</li>
        <li>Cada estabelecimento só enxerga os próprios dados: o isolamento é aplicado no banco de dados, por regras de acesso linha a linha, e não apenas na tela.</li>
        <li>Dentro de cada loja, o acesso a pedidos, clientes e financeiro depende das permissões dadas a cada pessoa da equipe; entregadores veem só as entregas atribuídas a eles.</li>
        <li>O link de acompanhamento de pedido usa um código aleatório e mostra apenas número, situação e valor — nunca nome, telefone ou endereço.</li>
        <li>Senhas são guardadas apenas de forma cifrada; chaves administrativas nunca ficam no site.</li>
        <li>As integrações opcionais recebem só uma lista fechada de campos, filtrada antes do envio. Os avisos de automação saem apenas dos nossos servidores, assinados digitalmente e com prazo curto, sem nunca impedir o registro de um pedido.</li>
      </UL>
      <p>Se ocorrer um incidente de segurança que possa causar risco relevante, avisaremos os afetados e a ANPD, conforme a lei.</p>

      <H2 id="contato">9. Contato e alterações</H2>
      <p>Encarregado pelo tratamento de dados (DPO) e canal de privacidade: <Mail />.</p>
      <p>Se esta política mudar de forma relevante, avisaremos no painel ou por e-mail antes de a mudança valer. A data da última atualização fica no topo da página.</p>
    </LegalLayout>
  )
}

export function Terms() {
  return (
    <LegalLayout title="Termos de Uso" updated={TERMS_UPDATED}>
      <p>Estes termos regem o uso do <strong>ORDENA</strong>, plataforma de cardápio digital, pedidos, entregas e gestão para restaurantes e deliveries. Ao criar uma conta ou fazer um pedido por uma loja que usa o ORDENA, você concorda com eles e com a <Link to="/privacidade" className="underline">Política de Privacidade</Link>.</p>

      <H2>1. O serviço</H2>
      <p>O ORDENA oferece ao estabelecimento um painel para cardápio, pedidos, cozinha, entregas, clientes e financeiro, e uma vitrine pública onde os clientes fazem pedidos. O pedido é registrado no sistema antes de ser encaminhado ao estabelecimento pelo WhatsApp.</p>

      <H2>2. Conta e responsabilidades do estabelecimento</H2>
      <UL>
        <li>Você deve informar dados verdadeiros, manter sua senha em sigilo e responder pelas ações feitas com sua conta e pelas pessoas que convidar para a equipe.</li>
        <li>O estabelecimento é responsável pelos produtos, preços, prazos, entregas e atendimento, e pela relação de consumo com seus clientes.</li>
        <li>Como controlador dos dados dos seus clientes, o estabelecimento deve usá-los apenas para atender pedidos e, para marketing, somente com o consentimento do cliente; e deve atender os pedidos de correção e exclusão dos titulares (o painel oferece essas funções).</li>
        <li>Não é permitido usar o ORDENA para atividades ilegais, envio de mensagens não solicitadas (spam), venda de produtos proibidos ou para violar direitos de terceiros.</li>
      </UL>

      <H2>3. Clientes que fazem pedidos</H2>
      <p>Ao fazer um pedido, você informa nome, WhatsApp e, para entregas, o endereço. Esses dados vão para o estabelecimento escolhido para preparar e entregar o pedido. Preço, disponibilidade, pagamento e entrega são de responsabilidade do estabelecimento.</p>

      <H2>4. Planos, pagamento e cancelamento</H2>
      <UL>
        <li>Os planos, seus recursos e preços aparecem na página inicial e no painel. Pode haver período de teste gratuito.</li>
        <li>O pagamento da assinatura é processado pelo Mercado Pago.</li>
        <li>Você pode trocar de plano ou cancelar no painel. Ao reduzir o plano, recursos podem ficar indisponíveis, mas os dados da loja não são apagados por causa disso.</li>
        <li>Condições comerciais já contratadas não são alteradas sem aviso prévio.</li>
      </UL>

      <H2>5. Disponibilidade e limitações</H2>
      <p>Trabalhamos para manter o serviço disponível e seguro, mas podem ocorrer interrupções para manutenção ou por falhas de fornecedores (hospedagem, banco de dados, e-mail, pagamento, WhatsApp). O ORDENA não se responsabiliza pela entrega de mensagens pelo WhatsApp, que depende do aplicativo do usuário, nem por prejuízos causados por uso indevido da conta ou por informações incorretas cadastradas pelo estabelecimento, nos limites da lei.</p>

      <H2>6. Propriedade intelectual</H2>
      <p>A marca e o software do ORDENA pertencem ao ORDENA. Os conteúdos que o estabelecimento cadastra (cardápio, fotos, logotipo) continuam sendo dele; ele nos autoriza a exibi-los na vitrine para prestar o serviço e garante ter direito de usá-los.</p>

      <H2>7. Encerramento</H2>
      <p>Você pode encerrar a conta a qualquer momento escrevendo para <Mail />. Podemos suspender contas que violem estes termos, avisando sempre que possível. Após o encerramento, os dados são tratados conforme a <Link to="/privacidade#retencao" className="underline">Política de Privacidade</Link>.</p>

      <H2>8. Alterações e lei aplicável</H2>
      <p>Podemos atualizar estes termos; mudanças relevantes serão avisadas com antecedência. Aplicam-se as leis brasileiras, incluindo o Código de Defesa do Consumidor quando cabível.</p>

      <H2>9. Contato</H2>
      <p>Dúvidas, solicitações ou reclamações: <Mail />.</p>
    </LegalLayout>
  )
}
