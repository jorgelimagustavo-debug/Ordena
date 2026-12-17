// Carregado sob demanda por src/lib/analytics.ts, só quando VITE_POSTHOG_KEY existe (pedaço separado do bundle).
// Configuração de privacidade do PostHog: veja os comentários de cada opção.
import posthog, { type CaptureResult } from 'posthog-js'

export function initPostHog(key: string, host: string, scrub: (ev: CaptureResult | null) => CaptureResult | null) {
  posthog.init(key, {
    api_host: host,
    person_profiles: 'identified_only',
    capture_pageview: false, // a tela vista é enviada por nós, com a rota já normalizada
    capture_pageleave: false,
    autocapture: false, // nada de capturar cliques, textos ou campos automaticamente
    rageclick: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_performance: false,
    enable_heatmaps: false,
    disable_session_recording: true, // gravação de sessão desligada até decisão explícita
    mask_all_text: true,
    mask_all_element_attributes: true,
    disable_surveys: true,
    disable_web_experiments: true,
    disable_product_tours: true,
    disable_external_dependency_loading: true, // não baixa scripts extras do PostHog
    advanced_disable_flags: true,
    respect_dnt: true,
    ip: false,
    save_referrer: false,
    persistence: 'localStorage',
    before_send: (ev) => scrub(ev),
  })
  return posthog
}
