import { cn } from '@/components/ui'

// Ícones das categorias da descoberta (Fase H), desenhados para o ORDENA: paleta da marca (laranja, creme, grafite),
// formas cheias e cantos arredondados. Sem emoji. Um por tipo de estabelecimento real (tenant_settings.segment).
// São decorativos: o nome da categoria sempre aparece em texto ao lado.
export type SegmentKey = 'pizzaria' | 'hamburgueria' | 'restaurante' | 'sorveteria' | 'cafeteria' | 'outro'

const O = '#EA580C', O2 = '#FB923C', C = '#FED7AA', C2 = '#FFEDD5', D = '#9A3412', G = '#34D399'

const ART: Record<SegmentKey | 'todas', React.ReactNode> = {
  pizzaria: (<>
    <path d="M9 13c9-5 21-5 30 0L24.8 41.6a1 1 0 0 1-1.6 0Z" fill={O2} />
    <path d="M7.4 10.6c10.6-6 22.6-6 33.2 0l-2.3 4.5c-9.2-5-19.4-5-28.6 0Z" fill={C} />
    <circle cx="19" cy="20" r="3.2" fill={D} /><circle cx="28.5" cy="21.5" r="2.8" fill={D} /><circle cx="23.5" cy="30" r="2.6" fill={D} />
    <circle cx="30" cy="16.6" r="1.2" fill={C2} /><circle cx="17.5" cy="26.8" r="1.1" fill={C2} />
  </>),
  hamburgueria: (<>
    <path d="M8 22c0-8 7.2-13 16-13s16 5 16 13Z" fill={O2} />
    <g fill={C2}><ellipse cx="18" cy="14.5" rx="1.4" ry=".8" /><ellipse cx="25" cy="12.5" rx="1.4" ry=".8" /><ellipse cx="31" cy="15.5" rx="1.4" ry=".8" /><ellipse cx="22" cy="18" rx="1.4" ry=".8" /></g>
    <path d="M6.5 24.5c2.5-1.6 4.2 1.4 6.9 0s4.3 1.5 7 0 4.3 1.5 7 0 4.3 1.5 7 0 4.3 1.6 7 0v2.4h-35Z" fill={G} />
    <rect x="7" y="26.5" width="34" height="5.2" rx="2.6" fill={D} />
    <path d="M7 31h34l-3.5 3.6H10.5Z" fill="#FDBA74" />
    <path d="M8 34.8h32a0 0 0 0 1 0 0 5.2 5.2 0 0 1-5.2 5.2H13.2A5.2 5.2 0 0 1 8 34.8Z" fill={O2} />
  </>),
  restaurante: (<>
    <ellipse cx="24" cy="37" rx="19" ry="5" fill={C} />
    <ellipse cx="24" cy="36" rx="13" ry="2.6" fill={C2} />
    <path d="M7.5 33.5C7.5 22.5 15 15 24 15s16.5 7.5 16.5 18.5Z" fill={O} />
    <path d="M12.5 28c1.2-4.8 4.8-8.2 9.4-9.2" stroke={C2} strokeWidth="2.2" fill="none" strokeLinecap="round" opacity=".7" />
    <rect x="21" y="9.5" width="6" height="6" rx="3" fill={D} />
    <rect x="6" y="32" width="36" height="3" rx="1.5" fill={D} />
  </>),
  sorveteria: (<>
    <path d="M14 24h20L25.3 44.3a1.4 1.4 0 0 1-2.6 0Z" fill="#FDBA74" />
    <path d="M16.6 27.5 26.5 38M20.5 24.6 29.6 34M27.4 24.6 18.4 34M31.4 27.5l-9.9 10.5" stroke={D} strokeWidth="1.3" opacity=".5" />
    <circle cx="17" cy="20" r="7.4" fill={C} /><circle cx="31" cy="20" r="7.4" fill={O2} />
    <circle cx="24" cy="12.5" r="8" fill={O} />
    <path d="M10 22.5c4.5 2.6 23.5 2.6 28 0V25H10Z" fill={C2} />
    <circle cx="21.2" cy="9.8" r="1.8" fill={C2} opacity=".85" />
  </>),
  cafeteria: (<>
    <path d="M10 20h23v9.5A9.5 9.5 0 0 1 23.5 39h-4A9.5 9.5 0 0 1 10 29.5Z" fill={O} />
    <path d="M33 22.5h2.2a5 5 0 0 1 0 10H32" stroke={O} strokeWidth="3" fill="none" />
    <ellipse cx="21.5" cy="20.4" rx="11.5" ry="2.4" fill={D} />
    <rect x="7" y="40" width="29" height="3" rx="1.5" fill={C} />
    <path d="M16.5 15.5c-1.6-2 1.6-3.4 0-5.6M21.5 15.5c-1.6-2 1.6-3.4 0-5.6M26.5 15.5c-1.6-2 1.6-3.4 0-5.6" stroke={C} strokeWidth="1.8" fill="none" strokeLinecap="round" />
  </>),
  // "Outros": a comanda, símbolo do ORDENA.
  outro: (<>
    <path d="M12 7h24a3 3 0 0 1 3 3v31l-4.5-3-4.5 3-4.5-3-4.5 3-4.5-3-4.5 3-4.5-3V10a3 3 0 0 1 3-3Z" fill={C} />
    <rect x="15" y="14" width="12" height="3.4" rx="1.7" fill={D} /><rect x="15" y="21.5" width="18" height="3.4" rx="1.7" fill={D} />
    <rect x="15" y="29" width="9" height="3.4" rx="1.7" fill={O} />
  </>),
  todas: (<>
    <rect x="8" y="8" width="13.5" height="13.5" rx="4" fill={O} /><rect x="26.5" y="8" width="13.5" height="13.5" rx="4" fill={C} />
    <rect x="8" y="26.5" width="13.5" height="13.5" rx="4" fill={C} /><rect x="26.5" y="26.5" width="13.5" height="13.5" rx="4" fill={O2} />
  </>),
}

export function CategoryIcon({ segment, className }: { segment: SegmentKey | 'todas'; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" className={cn('size-12 shrink-0', className)}>
      {ART[segment] ?? ART.outro}
    </svg>
  )
}
