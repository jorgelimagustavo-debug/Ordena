// E2E dos e-mails do Supabase Auth (SÓ Supabase local + Mailpit; nunca produção).
// Dispara os 6 e-mails reais pelo GoTrue local, lê cada um no Mailpit e confere assunto, português,
// logo, assinatura e links. Tira capturas no computador e no celular. Apaga as contas criadas no fim.
// Requer no config.toml local `[auth.email] enable_confirmations = true` para o e-mail de cadastro.
// Uso: LOCAL_SUPABASE_URL=… LOCAL_SUPABASE_PUBLISHABLE_KEY=… LOCAL_SUPABASE_SECRET_KEY=… [MAILPIT_URL=…] node scripts/e2e-emails.mjs <pasta>
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'

const URL_ = process.env.LOCAL_SUPABASE_URL, PUB = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY, SEC = process.env.LOCAL_SUPABASE_SECRET_KEY
const MAIL = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324'
const OUT = process.argv[2]
if (!URL_ || !PUB || !SEC || !OUT) { console.error('faltam LOCAL_SUPABASE_URL, LOCAL_SUPABASE_PUBLISHABLE_KEY, LOCAL_SUPABASE_SECRET_KEY ou <pasta>'); process.exit(2) }
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URL_) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(MAIL)) { console.error('ABORTADO: este teste só roda no Supabase local'); process.exit(2) }
mkdirSync(OUT, { recursive: true })

const LOGO = 'https://ordenaapp.com.br/email/ordena-logo-email.png'
const SUBJECTS = {
  confirmation: 'Confirme seu cadastro no Ordena', invite: 'Você foi convidado para uma equipe no Ordena',
  recovery: 'Redefina sua senha do Ordena', magic_link: 'Seu link de acesso ao Ordena',
  email_change: 'Confirme seu novo e-mail no Ordena', reauthentication: 'Seu código de confirmação do Ordena',
}
const ENGLISH = /\b(confirm your|follow this link|reset password|you have been invited|magic link|log ?in|sign ?up|your email|click here|change email|enter the code)\b/i
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✔ ${name}`) } else { fail++; console.log(`  ✘ ${name} ${extra}`) } }

const admin = createClient(URL_, SEC, { auth: { persistSession: false, autoRefreshToken: false } })
const anon = () => createClient(URL_, PUB, { auth: { persistSession: false, autoRefreshToken: false } })
const RUN = Date.now().toString(36)
const addr = (tag) => `qa.mail.${tag}.${RUN}@ordena.test`
const PASS = `Qa-${RUN}-Senha!9`
const created = new Set()

async function waitMail(to, subject) {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${to}" subject:"${subject}"`)}`).then((x) => x.json())
    if (r.messages?.length) return fetch(`${MAIL}/api/v1/message/${r.messages[0].ID}`).then((x) => x.json())
    await new Promise((res) => setTimeout(res, 500))
  }
  return null
}

const mails = {}
async function check(kind, to, extraChecks = () => {}) {
  console.log(`# ${kind}`)
  const m = await waitMail(to, SUBJECTS[kind])
  ok(`chegou com o assunto "${SUBJECTS[kind]}"`, !!m && m.Subject === SUBJECTS[kind], m?.Subject)
  if (!m) return
  mails[kind] = m
  const h = m.HTML ?? '', text = h.replace(/<[^>]+>/g, ' ').replace(/https?:\/\/\S+/g, ' ')
  ok('HTML em pt-BR, sem variáveis por preencher', h.includes('<html lang="pt-BR"') && !h.includes('{{') && !h.includes('<no value>'))
  ok('sem texto em inglês nem grafia antiga', !ENGLISH.test(text) && !/odena\b|rezend/i.test(h), text.match(ENGLISH)?.[0])
  ok('logo PNG por HTTPS, 160×35, com texto alternativo', h.includes(`<img src="${LOGO}" width="160" height="35" alt="ORDENA"`))
  ok('assinatura "Equipe Ordena" e contato de suporte', h.includes('Equipe Ordena') && h.includes('suporte@ordenaapp.com.br'))
  await extraChecks(h, m)
}
const linkOk = (h) => {
  const links = [...h.matchAll(/href="(http:\/\/127\.0\.0\.1:54321\/auth\/v1\/verify\?[^"]+)"/g)].map((x) => x[1].replace(/&amp;/g, '&'))
  return links.length === 2 && links[0] === links[1] && /token=[^&]+/.test(links[0]) && /type=/.test(links[0])
}

try {
  // 1. Cadastro
  const eC = addr('c'); created.add(eC)
  const su = await anon().auth.signUp({ email: eC, password: PASS, options: { emailRedirectTo: 'http://127.0.0.1:3000/onboarding' } })
  ok('cadastro aceito e aguardando confirmação', !su.error && !su.data.session, su.error?.message)
  await check('confirmation', eC, (h) => {
    ok('botão "Confirmar e-mail" e o mesmo link por extenso', h.includes('>Confirmar e-mail</a>') && linkOk(h))
    ok('mostra o e-mail da conta', h.includes(eC))
  })

  // conta confirmada para os demais
  const eR = addr('r'); created.add(eR)
  const cu = await admin.auth.admin.createUser({ email: eR, password: PASS, email_confirm: true })
  ok('conta de teste confirmada criada', !cu.error, cu.error?.message)

  // 2. Recuperação de senha
  const rr = await anon().auth.resetPasswordForEmail(eR, { redirectTo: 'http://127.0.0.1:3000/redefinir-senha' })
  ok('pedido de nova senha aceito', !rr.error, rr.error?.message)
  await check('recovery', eR, (h) => ok('botão "Criar nova senha" e link por extenso', h.includes('>Criar nova senha</a>') && linkOk(h)))

  // 3. Link de acesso
  await new Promise((res) => setTimeout(res, 1500)) // intervalo mínimo do GoTrue local entre e-mails ao mesmo endereço
  const ml = await anon().auth.signInWithOtp({ email: eR, options: { shouldCreateUser: false } })
  ok('pedido de link de acesso aceito', !ml.error, ml.error?.message)
  await check('magic_link', eR, (h) => ok('botão "Entrar no Ordena" e link por extenso', h.includes('>Entrar no Ordena</a>') && linkOk(h)))

  // 4. Convite da equipe (como a função staff-invite faz)
  const eI = addr('i'); created.add(eI)
  const inv = await admin.auth.admin.inviteUserByEmail(eI, { redirectTo: 'http://127.0.0.1:3000/entrar', data: { full_name: 'Ana Teste' } })
  ok('convite enviado', !inv.error, inv.error?.message)
  await check('invite', eI, (h) => {
    ok('cumprimenta pelo nome informado no convite', h.includes('Olá, Ana Teste!'))
    ok('botão "Aceitar convite" e link por extenso', h.includes('>Aceitar convite</a>') && linkOk(h))
  })
  const eI2 = addr('j'); created.add(eI2)
  await admin.auth.admin.inviteUserByEmail(eI2, { redirectTo: 'http://127.0.0.1:3000/entrar' })
  const m2 = await waitMail(eI2, SUBJECTS.invite)
  ok('convite sem nome: "Olá!" sem espaço vazio', !!m2 && m2.HTML.includes('Olá! Você foi convidado') && !m2.HTML.includes('Olá, !'))

  // 5. Troca de e-mail e 6. reautenticação (com sessão)
  const eE = addr('e'); created.add(eE)
  await admin.auth.admin.createUser({ email: eE, password: PASS, email_confirm: true })
  const s = anon()
  const li = await s.auth.signInWithPassword({ email: eE, password: PASS })
  ok('login da conta de teste', !li.error, li.error?.message)
  const eN = addr('n'); created.add(eN)
  const up = await s.auth.updateUser({ email: eN }, { emailRedirectTo: 'http://127.0.0.1:3000/entrar' })
  ok('pedido de troca de e-mail aceito', !up.error, up.error?.message)
  await check('email_change', eN, (h) => {
    ok('mostra o e-mail atual e o novo', h.includes(eE) && h.includes(eN))
    ok('botão "Confirmar novo e-mail" e link por extenso', h.includes('>Confirmar novo e-mail</a>') && linkOk(h))
  })
  const ra = await s.auth.reauthenticate()
  ok('pedido de código de reautenticação aceito', !ra.error, ra.error?.message)
  await check('reauthentication', eE, (h) => ok('código de 6 dígitos no e-mail', /letter-spacing:6px;color:#1C1917;">\d{6}<\/td>/.test(h)))

  // Remetente local (em produção o nome vem do SMTP do painel: "Ordena")
  console.log(`  · remetente local: ${mails.confirmation?.From?.Name ?? ''} <${mails.confirmation?.From?.Address ?? ''}>`)

  // Capturas: logo servida a partir do arquivo do repositório (o endereço público só existe depois da publicação)
  console.log('# Capturas e leitura no celular')
  const b = await chromium.launch()
  const logo = readFileSync('public/email/ordena-logo-email.png')
  for (const [vp, tag] of [[{ width: 900, height: 900 }, 'computador'], [{ width: 375, height: 800 }, 'celular']]) {
    const p = await b.newPage({ viewport: vp, deviceScaleFactor: 2 })
    await p.route(LOGO, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: logo }))
    for (const kind of Object.keys(SUBJECTS)) {
      if (!mails[kind]) continue
      await p.setContent(mails[kind].HTML, { waitUntil: 'load' })
      const img = await p.evaluate(() => { const i = document.querySelector('img'); return { w: i.naturalWidth, rw: i.getBoundingClientRect().width, rh: i.getBoundingClientRect().height } })
      const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (tag === 'celular') ok(`${kind}: cabe em 375 px sem rolagem lateral e logo 160×35`, over <= 0 && img.w === 320 && img.rw === 160 && img.rh === 35, JSON.stringify({ over, img }))
      if (tag === 'computador' || kind === 'confirmation' || kind === 'reauthentication') await p.screenshot({ path: `${OUT}/${tag}-${kind}.png`, fullPage: true })
    }
    await p.close()
  }
  await b.close()
  writeFileSync(`${OUT}/assuntos.json`, JSON.stringify(Object.fromEntries(Object.entries(mails).map(([k, m]) => [k, m.Subject])), null, 1))
} finally {
  // limpeza: só as contas criadas por este teste, pelo e-mail exato
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 })
  for (const u of data?.users ?? []) if (created.has(u.email) || (u.new_email && created.has(u.new_email))) await admin.auth.admin.deleteUser(u.id)
  const left = (await admin.auth.admin.listUsers({ perPage: 1000 })).data?.users.filter((u) => u.email?.startsWith('qa.mail.')).length
  ok('contas de teste apagadas', left === 0, String(left))
  await fetch(`${MAIL}/api/v1/messages`, { method: 'DELETE' })
}
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
