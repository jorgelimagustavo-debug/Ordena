// "Esgotado hoje": marcar/desmarcar um produto ou combo (migração 0033). Volta sozinho à meia-noite da loja.
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { Button, cn } from '@/components/ui'
import { useAction } from '@/components/gates'
import { isSoldOutToday } from '@/lib/availability'

export const canMarkSoldOut = (t: ReturnType<typeof useTenant>) => t.hasPermission('products.edit') || t.hasPermission('kitchen.update')

export function SoldOutToggle({ kind, id, name, until, onDone, className }: {
  kind: 'product' | 'combo'; id: string; name: string; until: string | null | undefined; onDone: () => void; className?: string }) {
  const t = useTenant()
  const run = useAction()
  const [busy, setBusy] = useState(false)
  const soldOut = isSoldOutToday(until)
  async function toggle() {
    setBusy(true)
    const r = await run(() => supabase.rpc('set_sold_out_today', { p_tenant: t.tenant.tenant_id,
      p_product: kind === 'product' ? id : null, p_combo: kind === 'combo' ? id : null, p_sold_out: !soldOut }),
      soldOut ? `${name} voltou a ficar disponível na loja` : `${name} marcado como esgotado hoje (volta sozinho amanhã)`)
    setBusy(false)
    if (r !== undefined) onDone()
  }
  return (
    <Button variant="secondary" loading={busy} onClick={toggle} aria-pressed={soldOut}
      aria-label={soldOut ? `Desmarcar esgotado hoje: ${name}` : `Marcar ${name} como esgotado hoje`}
      title={soldOut ? 'Esgotado hoje: toque para voltar a vender' : 'Marcar como esgotado até o fim do dia'}
      className={cn('px-2.5 py-1 text-xs', soldOut && 'border-danger-200 bg-danger-50 text-danger-700 hover:bg-danger-50', className)}>
      {soldOut ? 'Esgotado hoje' : 'Esgotou'}</Button>
  )
}
