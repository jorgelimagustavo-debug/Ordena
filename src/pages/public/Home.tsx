import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { ClipboardList, MessageCircle, ShoppingBag, Store, Utensils } from 'lucide-react'
import { LogoMark } from '@/components/Logo'
import { MerchantSection } from '@/components/discovery/merchants'
import { YourStores } from '@/components/discovery/yourStores'
import { NightFooter, NightHeader, NightPage, useNightChrome } from '@/components/discovery/shell'
import {
  BenefitStrip, ComandaEdge, Eyebrow, NightLink, SectionHeader, Steps, nightButtonClass,
} from '@/components/discovery/night'

/*
 * Página inicial pública no tema noturno: apresentação, Como funciona e a seção do lojista com os planos.
 * A lista "Lojas no ORDENA" saiu da inicial por decisão do proprietário (11/12/2026); a descoberta fica em /lojas.
 * Imagens: só a comanda da marca. Nada de nota, distância ou foto ilustrativa.
 */

const BENEFITS = [
  { icon: Utensils, title: 'Cardápio com preços atualizados pela própria loja' },
  { icon: ShoppingBag, title: 'Peça sem criar conta nem baixar aplicativo' },
  { icon: ClipboardList, title: 'Acompanhe o andamento pelo link do pedido' },
]

const STEPS = [
  { icon: Store, title: 'Escolha a loja', text: 'Veja quem está aberto agora, o tempo estimado e se tem entrega ou retirada.' },
  { icon: ShoppingBag, title: 'Monte o pedido', text: 'Escolha no cardápio, ajuste os detalhes e confira o total antes de enviar.' },
  { icon: MessageCircle, title: 'Envie e acompanhe', text: 'O pedido chega direto à loja e você acompanha cada etapa pelo link.' },
]

/** Composição gráfica da marca: a comanda do logotipo, em grande, como um pedido saindo. Decorativa. */
function HeroComanda() {
  return (
    <div aria-hidden className="relative mx-auto w-56 sm:w-64 lg:w-72">
      <div className="absolute -inset-10 rounded-full bg-brand-600/20 blur-3xl" />
      <div className="relative rotate-3 rounded-t-sheet bg-night-800 px-6 pb-4 pt-6 shadow-glow ring-1 ring-night-line">
        <div className="flex items-center gap-2">
          <LogoMark tone="dark" className="h-7" />
          <span className="text-xs font-bold uppercase tracking-[0.18em] text-night-muted">Pedido</span>
        </div>
        <div className="mt-5 space-y-3">
          <div className="h-3 w-3/5 rounded-full bg-night-soft/80" />
          <div className="h-3 w-11/12 rounded-full bg-night-soft/50" />
          <div className="h-3 w-4/5 rounded-full bg-night-soft/50" />
          <div className="h-3 w-2/5 rounded-full bg-brand-600" />
        </div>
        <div className="mt-6 flex items-center justify-between border-t border-dashed border-night-line pt-3">
          <span className="h-2.5 w-14 rounded-full bg-night-muted/60" />
          <span className="h-4 w-20 rounded-full bg-brand-400/90" />
        </div>
      </div>
      <ComandaEdge tone="night-800" className="relative rotate-3" />
    </div>
  )
}

export default function Home() {
  useNightChrome('ORDENA — Peça direto das lojas')
  // Links de outras páginas ("/#para-lojistas", "/#planos", antigo /para-lojistas) rolam até a seção.
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    const t = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(), 0)
    return () => clearTimeout(t)
  }, [hash])

  return (
    <NightPage>
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-night-800 focus:px-4 focus:py-3 focus:text-night-text">Ir para o conteúdo</a>
      <NightHeader />

      <main id="conteudo" tabIndex={-1} className="outline-none">
        {/* Hero */}
        <section aria-labelledby="hero-title" className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(60%_60%_at_75%_10%,rgb(234_88_12/0.22),transparent_70%)]" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 pb-10 pt-10 sm:pt-14 lg:grid-cols-[1.15fr_1fr] lg:pb-16 lg:pt-20">
            <div>
              <Eyebrow icon={Utensils}>Cardápio digital das lojas</Eyebrow>
              <h1 id="hero-title" className="mt-4 text-[2.25rem] font-extrabold leading-[1.08] tracking-tight sm:text-5xl lg:text-[3.5rem]">
                Peça <span className="text-brand-500">direto</span> das lojas que você gosta
              </h1>
              <p className="mt-4 max-w-xl text-base text-night-soft sm:text-lg">
                Lojas que usam o ORDENA® publicam aqui o próprio cardápio. Escolha, monte o pedido e envie para a loja, sem criar conta.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <NightLink to="/cadastro">Conhecer o ORDENA</NightLink>
                <a href="#planos" className={nightButtonClass('ghost')}>Ver planos</a>
              </div>
            </div>
            <div className="hidden sm:block"><HeroComanda /></div>
          </div>
          <div className="mx-auto max-w-6xl px-5"><BenefitStrip items={BENEFITS} /></div>
        </section>

        {/* Suas lojas: só aparece para quem já pediu neste aparelho (histórico local) */}
        <YourStores />

        {/* Como funciona */}
        <section aria-labelledby="como-title" className="mx-auto max-w-6xl px-5 py-14 sm:py-20">
          <SectionHeader id="como-title" title="Como funciona" />
          <div className="mt-6"><Steps steps={STEPS} /></div>
        </section>

        {/* Para lojistas: textos, benefícios e planos (antes em /para-lojistas) */}
        <MerchantSection />
      </main>

      <NightFooter />
    </NightPage>
  )
}
