// Aniversariantes (só quem informou a data de nascimento): dia, próximos 7 dias e mês.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Cake } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useAction } from '@/components/gates'
import { Badge, Button, Card, Empty, SegmentedControl, Table } from '@/components/ui'
import { daysUntilBirthday, formatPhone, isBirthdayIn, messageVars, renderMessage, type BirthdayRange, type CrmCustomer } from '@/lib/crm'
import { useCrm } from './context'
import { ContactButton, ExportButton } from './parts'
import { GrantCoupon } from './Coupons'

export const BIRTHDAY_TEXT = 'Feliz aniversário, {{nome_cliente}}! 🎉 A {{nome_loja}} preparou um presente: use o cupom {{cupom}} no seu próximo pedido. {{link_loja}}'
const ddmm = (b: string) => `${b.slice(8, 10)}/${b.slice(5, 7)}`

export default function Birthdays() {
  const crm = useCrm()
  const t = useTenant()
  const run = useAction()
  const [range, setRange] = useState<BirthdayRange>('week')
  const [granting, setGranting] = useState<CrmCustomer | null>(null)
  const withDate = crm.customers.filter((c) => c.birth_date)
  const list = withDate.filter((c) => isBirthdayIn(c.birth_date, crm.today, range))
    .sort((a, b) => daysUntilBirthday(a.birth_date!, crm.today) - daysUntilBirthday(b.birth_date!, crm.today))
  const contactedThisYear = (c: CrmCustomer) => !!c.last_contact_at && c.last_contact_at.slice(0, 4) === crm.today.slice(0, 4) && daysUntilBirthday(c.birth_date!, crm.today) <= 6
  const base = `/app/${t.tenant.slug}/crm`
  const msg = (c: CrmCustomer) => renderMessage(BIRTHDAY_TEXT.replace(' use o cupom {{cupom}} no seu próximo pedido.', ' esperamos você!'), messageVars(c, { name: crm.storeName, link: crm.storeLink }, null, crm.tz))
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl label="Aniversariantes" value={range} onChange={setRange}
          options={[{ value: 'day', label: `Hoje (${withDate.filter((c) => isBirthdayIn(c.birth_date, crm.today, 'day')).length})` },
            { value: 'week', label: `Próximos 7 dias (${withDate.filter((c) => isBirthdayIn(c.birth_date, crm.today, 'week')).length})` },
            { value: 'month', label: `Este mês (${withDate.filter((c) => isBirthdayIn(c.birth_date, crm.today, 'month')).length})` }]} />
        <div className="ml-auto flex gap-2">
          <ExportButton kind="birthdays" filename="aniversariantes.csv" head={['Nome', 'Telefone', 'Aniversário', 'Autoriza contato']}
            rows={() => list.map((c) => [c.name, formatPhone(c.phone), ddmm(c.birth_date!), c.consent ? 'sim' : 'não'])} />
          {t.can('crm.campaigns') && list.length > 0 && <Link className="inline-flex min-h-9 items-center rounded-control border border-line bg-white px-3 text-sm font-medium" to={`${base}/campanhas/nova?publico=birthday&faixa=${range}`}>Criar campanha</Link>}
        </div>
      </div>
      {!withDate.length ? <Empty icon={Cake} title="Nenhuma data de nascimento cadastrada">A data só entra quando o cliente informa. Registre no cadastro do cliente.</Empty>
        : !list.length ? <Card><p className="text-sm text-stone-600">Nenhum aniversariante neste período.</p></Card> : (
        <Table head={['Cliente', 'Aniversário', 'Mensagem', 'Cupom']}>
          {list.map((c) => {
            const d = daysUntilBirthday(c.birth_date!, crm.today)
            return (
              <tr key={c.id} data-testid="crm-birthday-row">
                <td className="px-3 py-2"><Link to={`${base}/clientes/${c.id}`} className="font-medium underline-offset-2 hover:underline">{c.name}</Link>
                  {contactedThisYear(c) && <Badge tone="green">contatado</Badge>}</td>
                <td className="px-3 py-2">{ddmm(c.birth_date!)} {d === 0 ? <Badge tone="orange">hoje</Badge> : d <= 6 ? <span className="text-xs text-stone-500">em {d} dia{d === 1 ? '' : 's'}</span> : null}</td>
                <td className="px-3 py-2"><div className="flex flex-wrap items-center gap-2">
                  <ContactButton c={c} kind="birthday" message={msg(c)} note="Mensagem de aniversário enviada pelo WhatsApp" onLogged={() => void crm.reload()} />
                  {t.can('crm.edit') && <Button variant="ghost" onClick={async () => {
                    const { data: u } = await supabase.auth.getUser()
                    const ok = await run(() => supabase.from('customer_interactions').insert({ tenant_id: t.tenant.tenant_id, customer_id: c.id, type: 'birthday',
                      content: 'Contato de aniversário registrado (feito fora do sistema)', created_by: u.user?.id }).select(), 'Contato registrado')
                    if (ok) void crm.reload()
                  }}>Registrar contato</Button>}</div></td>
                <td className="px-3 py-2">{t.can('crm.edit') && t.can('coupons.manage') ? <Button variant="secondary" onClick={() => setGranting(c)}>Cupom de aniversário</Button> : <span className="text-xs text-stone-500">—</span>}</td>
              </tr>)
          })}
        </Table>
      )}
      <p className="text-xs text-stone-500">{withDate.length} de {crm.customers.length} clientes informaram a data de nascimento.</p>
      {granting && <GrantCoupon customers={[granting]} reason="birthday" onClose={() => setGranting(null)} onDone={() => { setGranting(null); void crm.reload() }} />}
    </div>
  )
}
