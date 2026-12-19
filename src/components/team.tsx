// Peças da tela Equipe sem acesso a dados (usadas pela tela e pelo Storybook).
import { useId, useState, type ReactNode } from 'react'
import { Bike, Check, ChefHat, ClipboardCopy, ConciergeBell, Headset, KeyRound, MailCheck, MessageCircle, ShieldCheck, UserCog, UserPlus } from 'lucide-react'
import { Badge, Button, buttonClass, cn } from '@/components/ui'
import { accessMessage, accessWhatsappUrl, loginUrl, rolePreset, type AccessInfo, type TeamRole } from '@/lib/team'
import { Reveal } from '@/components/motion'

const ICONS: Record<string, typeof Headset> = { attendant: Headset, waiter: ConciergeBell, kitchen: ChefHat, courier: Bike, manager: UserCog }

/** "Como funciona" em 3 passos: adicionar, enviar o acesso e o primeiro login do funcionário. */
export function TeamHowItWorks({ origin, className }: { origin: string; className?: string }) {
  const steps: { icon: typeof Headset; title: string; text: ReactNode }[] = [
    { icon: UserPlus, title: 'Adicione a pessoa', text: 'Toque em "Adicionar funcionário", escolha a função e informe o e-mail dela.' },
    { icon: MessageCircle, title: 'Envie o acesso', text: 'Copie a mensagem pronta ou mande pelo WhatsApp. Se a pessoa ainda não tem conta, ela recebe também um e-mail de convite para criar a senha.' },
    { icon: KeyRound, title: 'Ela entra', text: <>Em <span className="font-medium text-ink">{loginUrl(origin).replace(/^https?:\/\//, '')}</span>, com o próprio e-mail e senha. O painel mostra só o que a função permite.</> },
  ]
  return (
    <section aria-labelledby="equipe-como-funciona" className={cn('rounded-card border border-line bg-white p-4', className)}>
      <h2 id="equipe-como-funciona" className="text-sm font-semibold text-ink">Como funciona em 3 passos</h2>
      <ol className="mt-3 grid gap-3 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-stone-100 text-sm font-bold text-ink">{i + 1}</span>
            <div className="min-w-0 text-sm">
              <p className="flex items-center gap-1.5 font-semibold text-ink"><s.icon className="size-4 text-stone-500" aria-hidden />{s.title}</p>
              <p className="mt-0.5 text-stone-600">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Escolha da função em cartões (rádios nativos): nome, para quem é e o que a pessoa acessa. */
export function RolePicker({ roles, value, onChange, disabled }:
  { roles: TeamRole[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const name = useId()
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="text-sm font-medium text-stone-700">Função</legend>
      <div className="mt-1 grid gap-2 sm:grid-cols-2">
        {roles.map((r) => {
          const p = rolePreset(r)
          const Icon = (r.is_system && ICONS[r.base_role]) || ShieldCheck
          const on = r.id === value
          return (
            <label key={r.id} className={cn('relative flex cursor-pointer gap-3 rounded-card border p-3 text-sm transition-colors',
              'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2',
              on ? 'border-ink bg-stone-50 ring-1 ring-ink' : 'border-line bg-white hover:border-stone-300', disabled && 'cursor-not-allowed opacity-60')}>
              <Icon className={cn('mt-0.5 size-5 shrink-0', on ? 'text-ink' : 'text-stone-500')} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5 font-semibold text-ink"><span id={`${name}-${r.id}-t`}>{r.name}</span>{!r.is_system && <Badge tone="violet">personalizado</Badge>}</span>
                <span id={`${name}-${r.id}-d`} className="block">
                  <span className="block text-xs text-stone-500">{p.audience}</span>
                  <span className="mt-1 block text-stone-700">{p.access}</span>
                </span>
              </span>
              <input type="radio" name={name} value={r.id} checked={on} onChange={() => onChange(r.id)}
                aria-labelledby={`${name}-${r.id}-t`} aria-describedby={`${name}-${r.id}-d`} className="mt-0.5 size-4 shrink-0 accent-ink focus-visible:outline-none" />
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Permissões reais da função escolhida, recolhidas (bloco opcional). */
export function RolePermissions({ items, total, manageHint }: { items: string[]; total?: number; manageHint?: ReactNode }) {
  return (
    <details className="group rounded-card border border-line bg-white p-3 text-sm">
      <summary className="cursor-pointer select-none font-medium text-ink marker:text-stone-400">
        Ver permissões desta função <span className="font-normal text-stone-500">({total ?? items.length})</span>
      </summary>
      {items.length ? (
        <ul className="mt-2 grid gap-1 text-stone-700 sm:grid-cols-2">
          {items.map((d) => <li key={d} className="flex gap-1.5"><Check className="mt-0.5 size-3.5 shrink-0 text-success-600" aria-hidden />{d}</li>)}
        </ul>
      ) : <p className="mt-2 text-stone-500">Nenhuma permissão marcada para esta função.</p>}
      {manageHint && <p className="mt-2 text-xs text-stone-500">{manageHint}</p>}
    </details>
  )
}

export interface AccessCardProps {
  info: AccessInfo
  phone?: string | null
  /** Copia o texto; devolve se deu certo. */
  onCopy: (text: string) => Promise<boolean> | boolean
  /** Ações extras (ex.: "Adicionar outro", "Concluir"). */
  footer?: ReactNode
  /** Aviso extra abaixo do resumo (ex.: vínculo do entregador). */
  note?: ReactNode
}

/** Confirmação depois de adicionar: resumo do membro, mensagem pronta, copiar e WhatsApp. */
export function AccessCard({ info, phone, onCopy, footer, note }: AccessCardProps) {
  const [copied, setCopied] = useState<boolean | null>(null)
  const message = accessMessage(info)
  const invited = info.kind === 'invited'
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <Reveal className="flex items-start gap-3 rounded-card border border-success-200 bg-success-50 p-3 text-sm text-success-800">
        {invited ? <MailCheck className="mt-0.5 size-5 shrink-0" aria-hidden /> : <Check className="mt-0.5 size-5 shrink-0" aria-hidden />}
        <div className="min-w-0">
          <h3 id={headingId} className="font-semibold">{invited ? 'Convite enviado' : 'Funcionário adicionado'}</h3>
          <p className="mt-0.5">{invited
            ? 'A pessoa ainda não tinha conta: enviamos um e-mail para ela criar a senha. Mande também a mensagem abaixo para ela saber o que fazer.'
            : 'A pessoa já tinha conta no ORDENA e já pode entrar. Mande a mensagem abaixo com o passo a passo.'}</p>
        </div>
      </Reveal>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-card border border-line bg-white p-3 text-sm">
        <dt className="text-stone-500">Nome</dt><dd className="min-w-0 break-words font-medium text-ink">{info.name || '—'}</dd>
        <dt className="text-stone-500">Função</dt><dd className="font-medium text-ink">{info.roleName}</dd>
        <dt className="text-stone-500">E-mail de login</dt><dd className="min-w-0 break-all font-medium text-ink">{info.email.trim().toLowerCase()}</dd>
        <dt className="text-stone-500">Situação</dt><dd>{invited ? <Badge tone="amber">aguardando criar a senha</Badge> : <Badge tone="green">ativo</Badge>}</dd>
      </dl>
      {note}
      <div>
        <p className="text-sm font-medium text-stone-700">Mensagem para o funcionário</p>
        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-card border border-line bg-stone-50 p-3 font-sans text-sm text-stone-800">{message}</pre>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" className="sm:flex-1" onClick={async () => setCopied(await onCopy(message))}>
          <ClipboardCopy className="size-4" aria-hidden />{copied ? 'Acesso copiado' : 'Copiar acesso'}
        </Button>
        <a href={accessWhatsappUrl(phone, message)} target="_blank" rel="noopener noreferrer" className={buttonClass('primary', 'sm:flex-1')}>
          <MessageCircle className="size-4" aria-hidden />Enviar no WhatsApp
        </a>
      </div>
      <p aria-live="polite" className="sr-only">{copied ? 'Mensagem de acesso copiada.' : copied === false ? 'Não foi possível copiar.' : ''}</p>
      {copied === false && <p className="text-sm text-danger-700">Não foi possível copiar. Selecione o texto da mensagem e copie manualmente.</p>}
      {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">{footer}</div>}
    </section>
  )
}
