import { useEffect, useState } from 'react'
import { ChevronRight, RotateCcw, Store } from 'lucide-react'
import { date } from '@/lib/format'
import { DEVICE_ORDERS_KEY, deviceStores, readDeviceOrders, reorderHref, type DeviceStore } from '@/lib/deviceOrders'
import { NightLink, SectionHeader, StoreLogo } from './night'

/*
 * "Suas lojas" na página inicial: SÓ o histórico deste aparelho (lib/deviceOrders), sem consultar o servidor.
 * Não aparece para quem nunca pediu neste navegador. O nome é o salvo no momento do pedido; o cardápio, o preço
 * e a disponibilidade de verdade aparecem ao abrir a loja ("Pedir de novo" mostra o que mudou).
 */
const MAX = 6

export function useDeviceStores(): DeviceStore[] {
  const [stores, setStores] = useState<DeviceStore[]>(() => deviceStores(readDeviceOrders()))
  useEffect(() => {
    // outra aba fez ou removeu um pedido
    const sync = (e: StorageEvent) => { if (e.key === null || e.key === DEVICE_ORDERS_KEY) setStores(deviceStores(readDeviceOrders())) }
    addEventListener('storage', sync)
    return () => removeEventListener('storage', sync)
  }, [])
  return stores
}

export function YourStores() {
  const stores = useDeviceStores()
  if (stores.length === 0) return null
  return (
    <section aria-labelledby="suas-lojas-title" id="suas-lojas" className="mx-auto max-w-6xl scroll-mt-20 px-5 pt-12 sm:pt-16">
      <SectionHeader id="suas-lojas-title" title="Suas lojas" action={{ label: 'Seus pedidos', to: '/pedidos' }} />
      <p className="mt-1 text-sm text-night-muted">Onde você já pediu por este aparelho.</p>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {stores.slice(0, MAX).map((s) => (
          <li key={s.slug} className="flex min-w-0 flex-col gap-4 rounded-sheet border border-night-line bg-night-800 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <StoreLogo store={{ name: s.name, logo_path: null }} className="size-12" />
              <div className="min-w-0">
                <p className="truncate font-extrabold text-night-text">{s.name}</p>
                <p className="tabular text-sm text-night-soft">
                  Último pedido em {date(s.last.placed_at)}{s.count > 1 ? ` · ${s.count} pedidos` : ''}
                </p>
              </div>
            </div>
            <div className="mt-auto flex flex-wrap gap-2">
              {s.repeat
                ? <NightLink to={reorderHref(s.repeat)} variant="secondary" className="flex-1 border-brand-600/60"
                    aria-label={`Pedir de novo em ${s.name}`}><RotateCcw className="size-4" aria-hidden />Pedir de novo</NightLink>
                : null}
              <NightLink to={`/${s.slug}`} variant="ghost" className={s.repeat ? '' : 'flex-1'} aria-label={`Ver cardápio de ${s.name}`}>
                <Store className="size-4" aria-hidden />Ver cardápio{!s.repeat && <ChevronRight className="size-4" aria-hidden />}
              </NightLink>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
