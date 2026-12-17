import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { areaOf, normalizeRoute, startAnalytics, trackEvent } from '@/lib/analytics'

/**
 * Envia "tela vista" a cada troca de rota, com o caminho já normalizado (sem token, loja, ids, query ou #).
 * Também começa a baixar o PostHog depois que a página termina de carregar. Sem VITE_POSTHOG_KEY, não faz nada.
 */
export function RouteAnalytics() {
  const { pathname } = useLocation()
  useEffect(() => {
    const go = () => startAnalytics()
    if (document.readyState === 'complete') go()
    else { window.addEventListener('load', go, { once: true }); return () => window.removeEventListener('load', go) }
  }, [])
  useEffect(() => {
    const route = normalizeRoute(pathname)
    trackEvent('page_viewed', { route, area: areaOf(route) })
  }, [pathname])
  return null
}
