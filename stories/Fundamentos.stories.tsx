import type { Meta, StoryObj } from '@storybook/react-vite'
import DesignSystem from '@/pages/app/DesignSystem'

/**
 * Guia visual oficial: a própria página interna /app/:slug/design-system (src/pages/app/DesignSystem.tsx),
 * com cores da marca, superfícies, estados, tipografia Manrope, pesos, raios, sombras, tokens noturnos e o kit.
 * Renderizada aqui sem alterações, para que o Storybook e o app nunca divirjam.
 */
const meta = { title: 'Fundamentos', parameters: { theme: 'claro', layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const GuiaVisual: Story = { name: 'Guia visual (tokens e kit)', render: () => <div className="mx-auto max-w-5xl p-4 sm:p-6"><DesignSystem /></div> }
