// Lê um cardápio em PDF ou foto com a Gemini API e grava os itens como RASCUNHO para revisão do dono.
// * A chave fica só na variável de ambiente GEMINI_API_KEY desta função (nunca no código ou no navegador).
// * Permissão, limites da loja e teto de gasto mensal são conferidos no banco (ai_import_begin) com o token do
//   usuário; o tenant vem do registro da importação, nunca do corpo da requisição.
// * O arquivo do bucket privado é apagado logo depois de lido, dê certo ou não.
// * A resposta do modelo passa pela validação anti-invenção (_shared/menuExtract.ts) e depois pela revisão.
import { handler, HttpError, json, requireUser, serviceClient } from '../_shared/http.ts'
import { buildRequest, pdfInfo, sniff, toBase64, validateExtraction } from '../_shared/menuExtract.ts'

const BUCKET = 'tenant-imports'
const API = 'https://generativelanguage.googleapis.com/v1beta/models'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const FALLBACK = ' Use uma planilha (CSV ou Excel) ou cadastre os produtos manualmente.'

/** Falha esperada, com mensagem segura para mostrar ao dono. */
class ReadError extends Error {}

type Usage = { input_tokens: number; output_tokens: number; billed: boolean }

Deno.serve(handler(async (req) => {
  const { sb } = await requireUser(req)
  const body = await req.json().catch(() => ({}))
  const svc = serviceClient()
  const key = Deno.env.get('GEMINI_API_KEY') ?? ''

  if (body?.action === 'health') {
    await sweep(svc)
    return json(req, { configured: key.length > 0 })
  }
  const importId = body?.import_id
  if (typeof importId !== 'string' || !UUID.test(importId)) throw new HttpError(400, 'import_id inválido')

  if (!key) {
    // sem chave configurada: encerra o envio (nada foi cobrado) e apaga o arquivo
    const c = await sb.rpc('cancel_menu_import', { p_import: importId })
    if (c.error) throw new HttpError(c.error.code === '42501' ? 403 : 409, c.error.message)
    await sweep(svc)
    return json(req, { status: 'failed', reason: 'not_configured', error: 'A leitura por IA ainda não está disponível.' + FALLBACK })
  }

  // permissão, loja ativa, limites e reserva do custo máximo (com o token do usuário)
  const begin = await sb.rpc('ai_import_begin', { p_import: importId })
  if (begin.error) throw new HttpError(begin.error.code === '42501' ? 403 : 409, begin.error.message)
  const b = begin.data as { ok: boolean; reason?: string; call_id: string; tenant_id: string; storage_path: string; mime_type: string
    model: string; max_output_tokens: number; max_pages: number }
  if (!b.ok) {
    await sweep(svc)
    const msg = b.reason === 'budget' ? 'A leitura por IA atingiu o limite deste mês.'
      : b.reason === 'disabled' ? 'A leitura por IA está desativada no momento.' : 'Esta loja atingiu o limite de leituras por IA.'
    return json(req, { status: 'failed', reason: b.reason, error: msg + FALLBACK })
  }

  const usage: Usage = { input_tokens: 0, output_tokens: 0, billed: false }
  let fileDeleted = false
  let result: Record<string, unknown>
  try {
    if (!b.storage_path.startsWith(`${b.tenant_id}/`)) throw new ReadError('Arquivo inválido.')
    const dl = await svc.storage.from(BUCKET).download(b.storage_path)
    if (dl.error || !dl.data) throw new ReadError('O arquivo não chegou ao servidor. Envie de novo.')
    const bytes = new Uint8Array(await dl.data.arrayBuffer())
    // apaga já: daqui em diante o arquivo só existe na memória desta execução
    const rm = await svc.storage.from(BUCKET).remove([b.storage_path])
    fileDeleted = !rm.error

    const bad = sniff(bytes, b.mime_type)
    if (bad) throw new ReadError(bad)
    if (b.mime_type === 'application/pdf') {
      const info = pdfInfo(bytes)
      if (info.encrypted) throw new ReadError('PDF protegido por senha não pode ser lido.')
      if (info.pages > b.max_pages) throw new ReadError(`O PDF tem ${info.pages} páginas; o limite é ${b.max_pages}. Divida o arquivo.`)
    }
    const data = toBase64(bytes)
    // contagem de tokens (gratuita) antes da leitura paga: barra arquivos grandes demais
    const count = await gemini(key, b.model, 'countTokens', { contents: buildRequest(b.mime_type, data, 1024, false).contents })
    if (!count.ok) throw count.error
    const total = Number((count.body as { totalTokens?: number }).totalTokens ?? 0)
    if (total > b.max_pages * 2000 + 2000) throw new ReadError(`O arquivo é grande demais para ler de uma vez (mais de ${b.max_pages} páginas). Divida o arquivo.`)

    let gen = await gemini(key, b.model, 'generateContent', buildRequest(b.mime_type, data, b.max_output_tokens, true))
    if (!gen.ok && gen.status === 400 && /thinking/i.test(gen.message)) {
      gen = await gemini(key, b.model, 'generateContent', buildRequest(b.mime_type, data, b.max_output_tokens, false))
    }
    if (!gen.ok) throw gen.error
    const r = gen.body as { candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[]
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }; promptFeedback?: { blockReason?: string } }
    const u = r.usageMetadata ?? {}
    usage.billed = true
    usage.input_tokens = u.promptTokenCount ?? total
    usage.output_tokens = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0)
    const cand = r.candidates?.[0]
    if (r.promptFeedback?.blockReason || !cand) throw new ReadError('O serviço de IA recusou este arquivo.' + FALLBACK)
    if (cand.finishReason === 'MAX_TOKENS') throw new ReadError('O cardápio é grande demais para ler de uma vez. Divida o arquivo em partes.')
    const text = (cand.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')
    let parsed: unknown
    try { parsed = JSON.parse(text) } catch { throw new ReadError('A leitura não veio no formato esperado. Tente de novo.') }
    const v = validateExtraction(parsed)
    if (!v.isMenu && v.items.length === 0) throw new ReadError('Este arquivo não parece ser um cardápio.')
    result = { ok: true, items: v.items, stats: v.stats }
  } catch (e) {
    if (!(e instanceof ReadError)) console.error('menu-import-extract', e instanceof Error ? e.message : 'erro')
    result = { ok: false, error: e instanceof ReadError ? e.message : 'Não foi possível ler o arquivo agora. Tente de novo em alguns minutos.' }
  }
  if (!fileDeleted) {
    const rm = await svc.storage.from(BUCKET).remove([b.storage_path])
    fileDeleted = !rm.error
  }
  const fin = await svc.rpc('ai_import_finish', { p_import: importId, p_call: b.call_id, p_result: { ...result, usage, file_deleted: fileDeleted } })
  if (fin.error) { console.error('ai_import_finish', fin.error.message); throw new HttpError(500, 'Erro ao gravar a leitura') }
  await sweep(svc)
  return json(req, fin.data)
}))

/** Chamada à Gemini API: a chave vai só no cabeçalho; nada dela é registrado. */
async function gemini(key: string, model: string, method: 'countTokens' | 'generateContent', payload: unknown):
  Promise<{ ok: true; body: unknown } | { ok: false; status: number; message: string; error: ReadError }> {
  if (!/^[a-z0-9.-]{3,60}$/.test(model)) return { ok: false, status: 0, message: 'model', error: new ReadError('Configuração da IA inválida.') }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), method === 'countTokens' ? 20000 : 110000)
  try {
    const res = await fetch(`${API}/${model}:${method}`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(payload),
    })
    const text = await res.text()
    if (res.ok) {
      try { return { ok: true, body: JSON.parse(text) } } catch { /* cai no erro abaixo */ }
    }
    let message = ''
    try { message = String(JSON.parse(text)?.error?.message ?? '') } catch { /* sem corpo */ }
    console.error('gemini', method, res.status, message.slice(0, 200))
    const user = res.status === 429 ? 'O serviço de IA está ocupado. Tente de novo em alguns minutos.'
      : res.status === 400 && /image|pdf|document|mime|unsupported|invalid argument/i.test(message) ? 'O serviço de IA não conseguiu abrir este arquivo.' + FALLBACK
      : 'Não foi possível ler o arquivo agora. Tente de novo em alguns minutos.'
    return { ok: false, status: res.status, message, error: new ReadError(user) }
  } catch {
    return { ok: false, status: 0, message: 'timeout', error: new ReadError('A leitura demorou demais. Tente de novo ou use um arquivo menor.') }
  } finally {
    clearTimeout(timer)
  }
}

/** Rede de segurança: apaga arquivos que ficaram no bucket (envio abandonado, cancelado ou falha ao apagar). */
async function sweep(svc: ReturnType<typeof serviceClient>) {
  try {
    const { data } = await svc.rpc('ai_import_stale_files')
    const rows = (data ?? []) as { id: string; storage_path: string }[]
    if (!rows.length) return
    const { error } = await svc.storage.from(BUCKET).remove(rows.map((r) => r.storage_path))
    if (!error) await svc.rpc('ai_import_files_deleted', { p_ids: rows.map((r) => r.id) })
  } catch (e) {
    console.error('sweep', e instanceof Error ? e.message : 'erro')
  }
}
