// Envio de PDF/foto do cardápio para leitura por IA (no servidor). O navegador nunca fala com a IA:
// cria o rascunho, envia o arquivo ao bucket PRIVADO no caminho reservado e pede a leitura à Edge Function.
import { supabase } from '@/lib/supabase'

export type AiKind = 'pdf' | 'image'
export interface AiStatus { available: boolean; reason: 'disabled' | 'budget' | 'tenant_monthly' | 'tenant_daily' | null; daily_used: number; daily_limit: number; max_pages: number; max_mb: number }
export const AI_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'webp']
export const AI_FALLBACK = 'Use uma planilha (CSV ou Excel) ou cadastre os produtos manualmente.'
export const MAX_AI_BYTES = 10 * 1024 * 1024

export function aiReasonText(reason: AiStatus['reason'] | 'not_configured', dailyLimit = 5): string {
  switch (reason) {
    case 'budget': return 'A leitura por IA atingiu o limite deste mês.'
    case 'tenant_monthly': return 'Esta loja atingiu o limite mensal de leituras por IA.'
    case 'tenant_daily': return `Esta loja já fez ${dailyLimit} leituras por IA hoje. Tente amanhã.`
    case 'not_configured': return 'A leitura por IA ainda não está disponível.'
    default: return 'A leitura por IA está desativada no momento.'
  }
}

export function aiKindOf(name: string): { kind: AiKind; mime: string } | null {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (ext === 'pdf') return { kind: 'pdf', mime: 'application/pdf' }
  if (ext === 'jpg' || ext === 'jpeg') return { kind: 'image', mime: 'image/jpeg' }
  if (ext === 'png') return { kind: 'image', mime: 'image/png' }
  if (ext === 'webp') return { kind: 'image', mime: 'image/webp' }
  return null
}

/** Fotos grandes são reduzidas no navegador (lado maior 2400 px, JPEG): menos dados enviados e leitura mais barata. */
export async function shrinkPhoto(file: File): Promise<{ blob: Blob; mime: string }> {
  const fallback = { blob: file as Blob, mime: aiKindOf(file.name)?.mime ?? file.type }
  if (typeof createImageBitmap !== 'function') return fallback
  try {
    const bmp = await createImageBitmap(file)
    const max = 2400
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
    if (scale === 1 && file.size <= 4 * 1024 * 1024) { bmp.close(); return fallback }
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
    const g = canvas.getContext('2d'); if (!g) { bmp.close(); return fallback }
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height)
    g.drawImage(bmp, 0, 0, canvas.width, canvas.height); bmp.close()
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85))
    return blob ? { blob, mime: 'image/jpeg' } : fallback
  } catch { return fallback }
}

export class AiImportError extends Error {
  constructor(message: string, public importId?: string) { super(message) }
}

/** Fluxo completo; devolve o id do rascunho em revisão. `onStep` informa a etapa para a tela. */
export async function runAiImport(tenantId: string, file: File, onStep: (s: 'preparing' | 'uploading' | 'reading') => void): Promise<string> {
  const kind = aiKindOf(file.name)
  if (!kind) throw new AiImportError('Envie um PDF ou uma foto (JPG, PNG ou WebP).')
  onStep('preparing')
  const { blob, mime } = kind.kind === 'image' ? await shrinkPhoto(file) : { blob: file as Blob, mime: kind.mime }
  if (blob.size === 0) throw new AiImportError('O arquivo está vazio.')
  if (blob.size > MAX_AI_BYTES) throw new AiImportError('O arquivo precisa ter até 10 MB.')

  const c = await supabase.rpc('create_ai_menu_import', { p_tenant: tenantId, p_kind: kind.kind, p_file_name: file.name, p_mime: mime, p_size: blob.size })
  if (c.error) throw new AiImportError(c.error.message)
  const { id, path } = c.data as { id: string; path: string }

  onStep('uploading')
  const up = await supabase.storage.from('tenant-imports').upload(path, blob, { contentType: mime, upsert: false, cacheControl: '0' })
  if (up.error) {
    await supabase.rpc('cancel_menu_import', { p_import: id })
    throw new AiImportError('Não foi possível enviar o arquivo. Verifique a conexão e tente de novo.')
  }

  onStep('reading')
  const r = await supabase.functions.invoke('menu-import-extract', { body: { import_id: id } })
  if (!r.error) {
    const d = r.data as { status: string; error?: string }
    if (d?.status === 'review') return id
    throw new AiImportError(d?.error ?? 'Não foi possível ler o arquivo.', id)
  }
  // resposta perdida (rede ou tempo): a leitura pode ter terminado no servidor; acompanha pelo status
  const deadline = Date.now() + 150000
  while (Date.now() < deadline) {
    const s = await supabase.from('menu_imports').select('status, error').eq('id', id).single()
    if (s.data?.status === 'review') return id
    if (s.data && !['uploaded', 'processing'].includes(s.data.status)) throw new AiImportError(s.data.error ?? 'Não foi possível ler o arquivo.', id)
    if (s.data?.status === 'uploaded') { await supabase.rpc('cancel_menu_import', { p_import: id }); break }
    await new Promise((ok) => setTimeout(ok, 3000))
  }
  let msg = 'Não foi possível ler o arquivo agora. Tente de novo em alguns minutos.'
  try {
    const ctx = (r.error as { context?: Response }).context
    const body = ctx && typeof ctx.json === 'function' ? await ctx.json() : null
    if (body?.error) msg = String(body.error)
  } catch { /* sem corpo */ }
  throw new AiImportError(msg, id)
}
