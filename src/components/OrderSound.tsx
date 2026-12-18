import { useState, useSyncExternalStore } from 'react'
import { Volume2 } from 'lucide-react'
import { Button, Card, Field, Select } from '@/components/ui'
import { loadSoundPrefs, REPEATS, saveSoundPrefs, subscribeSoundPrefs, testSound, TONES, type Repeat, type SoundPrefs, type Tone } from '@/lib/newOrderAlert'

// Preferência por aparelho, sincronizada entre telas e abas (evento local + 'storage').
const snap = () => { const p = loadSoundPrefs(); return `${p.tone}|${p.repeat}` }
export function useSoundPrefs(): SoundPrefs {
  const s = useSyncExternalStore(subscribeSoundPrefs, snap, () => 'duplo|until')
  const [tone, repeat] = s.split('|') as [Tone, Repeat]
  return { tone, repeat }
}

/** Campos do "Som de novo pedido": toque, repetição e "Testar som" (que também libera o som do navegador). */
export function OrderSoundFields({ onUnlocked }: { onUnlocked?: (on: boolean) => void }) {
  const prefs = useSoundPrefs()
  const [test, setTest] = useState<null | 'ok' | 'blocked'>(null)
  const [busy, setBusy] = useState(false)
  async function play() {
    setBusy(true)
    const on = await testSound(prefs.tone)
    setBusy(false)
    setTest(on ? 'ok' : 'blocked')
    onUnlocked?.(on)
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Toque">
          <Select value={prefs.tone} onChange={(e) => { saveSoundPrefs({ tone: e.target.value as Tone }); setTest(null) }}>
            {TONES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
        <Field label="Ao receber pedido">
          <Select value={prefs.repeat} onChange={(e) => saveSoundPrefs({ repeat: e.target.value as Repeat })}>
            {REPEATS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" variant="secondary" loading={busy} onClick={() => void play()}><Volume2 className="size-4" aria-hidden />Testar som</Button>
        <span role="status" className="text-xs text-stone-600">
          {test === 'ok' ? 'Som liberado neste aparelho.' : test === 'blocked' ? 'O navegador não liberou o som. Verifique o volume e as permissões do site.' : ''}</span>
      </div>
      <p className="text-xs text-stone-500">Vale só para este aparelho e navegador. Cada pedido toca uma vez por aviso, mesmo com várias abas abertas;
        em "Repetir até aceitar", o aviso volta a cada 20 segundos até você abrir ou aceitar o pedido.</p>
    </div>
  )
}

/** Cartão para Configurações (mesmo bloco que abre pelo alto-falante da fila de Pedidos). */
export function OrderSoundCard() {
  return (
    <Card title={<span className="flex items-center gap-2"><Volume2 className="size-4" aria-hidden />Som de novo pedido</span>}>
      <p className="mb-3 text-sm text-stone-600">Toca um alarme no painel quando entra pedido novo, com o painel aberto.</p>
      <OrderSoundFields />
    </Card>
  )
}
