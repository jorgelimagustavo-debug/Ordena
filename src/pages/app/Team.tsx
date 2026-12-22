import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Users } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useBusy } from '@/lib/useBusy'
import { parseEngineError } from '@/lib/errors'
import { dateTime } from '@/lib/format'
import { notify } from '@/lib/notify'
import { trackEvent } from '@/lib/analytics'
import { signalBridge } from '@/lib/n8nBridge'
import { defaultRoleId, inviteErrorText, isValidEmail, pickerRoles, type AccessKind, type TeamRole } from '@/lib/team'
import { Alert, Badge, Button, Card, cn, confirmAction, Empty, Field, Input, LoadError, Modal, PageHeader, PageSkeleton, Select, StaleDataAlert, Table, useToast } from '@/components/ui'
import { FeatureGate, LimitMeter, LockedFeature, useAction } from '@/components/gates'
import { AccessCard, RolePermissions, RolePicker, TeamHowItWorks } from '@/components/team'

interface Member { id: string; user_id: string; role_id: string; status: string; display_name: string | null; is_owner: boolean; created_at: string }
type Role = TeamRole
interface Perm { key: string; module: string; action: string; feature_key: string | null; description: string; sort_order: number }
interface InviteForm { name: string; email: string; phone: string; role_id: string }
interface Added { kind: AccessKind; memberId: string | null; form: InviteForm; roleName: string; baseRole: string }

export default function Team() {
  return <FeatureGate feature="employee_management" permission="employees.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const { busy, run: once } = useBusy({ onTimeout: () => toast('A ação demorou demais para responder. Confira a lista antes de tentar de novo.', 'warning') })
  const tid = t.tenant.tenant_id
  const members = useData<Member[]>(() => supabase.from('tenant_users').select('*').eq('tenant_id', tid).order('created_at'), [tid])
  const roles = useData<Role[]>(() => supabase.from('roles').select('*').eq('tenant_id', tid).order('is_system', { ascending: false }).order('name'), [tid])
  const perms = useData<Perm[]>(() => supabase.from('permissions').select('*').order('sort_order'), [])
  const rp = useData<{ role_id: string; permission_key: string }[]>(() => supabase.from('role_permissions').select('role_id, permission_key').eq('tenant_id', tid), [tid])
  const profiles = useData<{ id: string; full_name: string | null }[]>(() => supabase.from('profiles').select('id, full_name'), [tid])
  const [tab, setTab] = useState<'members' | 'roles'>('members')
  const [invite, setInvite] = useState<InviteForm | null>(null)
  const [inviteError, setInviteError] = useState('')
  const [added, setAdded] = useState<Added | null>(null)
  const [courierLinked, setCourierLinked] = useState(false)
  const [editRole, setEditRole] = useState<{ role: Partial<Role>; keys: Set<string> } | null>(null)
  const canManage = t.can('employees.manage')
  const canRoles = t.can('roles.manage', 'custom_permissions')
  const canCouriers = t.can('couriers.manage', 'delivery_management')
  const origin = window.location.origin

  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.name ?? '—'
  const modules = useMemo(() => Array.from(new Set((perms.data ?? []).map((p) => p.module))), [perms.data])
  const choices = useMemo(() => pickerRoles(roles.data ?? []), [roles.data])
  const others = (members.data ?? []).filter((m) => !m.is_owner)
  const permsOf = (roleId: string) => {
    const keys = new Set((rp.data ?? []).filter((x) => x.role_id === roleId).map((x) => x.permission_key))
    return (perms.data ?? []).filter((p) => keys.has(p.key)).map((p) => p.description)
  }

  function openInvite() {
    setInviteError(''); setAdded(null); setCourierLinked(false)
    setInvite({ name: '', email: '', phone: '', role_id: defaultRoleId(roles.data ?? []) })
  }
  function closeInvite() { if (!busy) { setInvite(null); setAdded(null) } }

  async function sendInvite() {
    const f = invite
    if (!f) return
    setInviteError('')
    const role = roles.data?.find((r) => r.id === f.role_id)
    const res = await once('invite', async (): Promise<Added | null> => {
      const email = f.email.trim()
      const name = f.name.trim()
      const { data, error } = await supabase.rpc('add_member', { p_tenant: tid, p_email: email, p_role_id: f.role_id, p_display_name: name || null })
      if (!error) return { kind: 'added', memberId: (data as string | null) ?? null, form: f, roleName: role?.name ?? '', baseRole: role?.base_role ?? '' }
      if (parseEngineError(error).kind === 'generic' && /Nenhuma conta/.test(error.message)) {
        // conta inexistente: convite por e-mail via Edge Function (permissão e limite conferidos no servidor)
        const r = await supabase.functions.invoke<{ member_id?: string }>('staff-invite', { body: { tenant_id: tid, email, role_id: f.role_id, display_name: name } })
        if (r.error) {
          const res = (r.error as { context?: { status?: number; headers?: Headers } }).context
          const retry = Number(res?.headers?.get?.('Retry-After'))
          setInviteError(inviteErrorText(res?.status, Number.isFinite(retry) ? retry : null))
          return null
        }
        return { kind: 'invited', memberId: r.data?.member_id ?? null, form: f, roleName: role?.name ?? '', baseRole: role?.base_role ?? '' }
      }
      await run(async () => ({ data: null, error }))
      return null
    })
    if (!res) return
    setAdded(res); setInvite(null)
    if (!t.tenant.is_test) trackEvent('team_member_added', { result: res.kind, role: res.baseRole, tenant_id: tid })
    if (res.memberId) signalBridge({ type: 'staff.access_created', member_id: res.memberId }, t.tenant)
    members.reload(); t.reload()
  }

  async function linkCourier() {
    if (!added?.memberId) return
    const f = added.form
    const ok = await once('courier', () => run(() => supabase.rpc('upsert_courier', {
      p_tenant: tid, p_id: null, p_name: f.name.trim() || f.email.trim().split('@')[0], p_phone: f.phone.trim() || null,
      p_vehicle: null, p_member: added.memberId, p_active: true,
    }), 'Cadastro de entregador criado'))
    if (ok !== undefined) setCourierLinked(true)
  }

  async function saveRole() {
    if (!editRole) return
    await once('role', async () => {
      let id = editRole.role.id
      if (!id) {
        const r = await run(() => supabase.from('roles').insert({ tenant_id: tid, key: (editRole.role.name ?? 'papel').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').slice(0, 40),
          name: editRole.role.name, description: editRole.role.description ?? null, base_role: 'custom' }).select())
        id = (r as Role[] | undefined)?.[0]?.id
        if (!id) return
      }
      const ok = await run(() => supabase.rpc('set_role_permissions', { p_role: id, p_permissions: Array.from(editRole.keys) }), 'Permissões salvas')
      if (ok !== undefined) { setEditRole(null); roles.reload(); rp.reload() }
    })
  }

  const memberAction = (m: Member, label: string, args: Record<string, unknown>) =>
    once(`member:${m.id}`, async () => { await run(() => supabase.rpc('update_member', { p_member: m.id, ...args }), label); await members.reload(); if ('p_status' in args) await t.reload() })

  const retry = () => Promise.all([members.reload(), roles.reload(), rp.reload(), perms.reload(), profiles.reload()])
  if ((members.error && !members.data) || (roles.error && !roles.data))
    return <LoadError title="Não foi possível carregar a equipe" message={members.error ?? roles.error} onRetry={retry} />
  if (members.loading || roles.loading) return <PageSkeleton label="Carregando equipe…" rows={4} />
  const stale = members.error ?? roles.error
  const inviteValid = !!invite && isValidEmail(invite.email) && !!invite.role_id
  const chosen = invite ? roles.data?.find((r) => r.id === invite.role_id) : undefined
  return (
    <div className="space-y-5">
      <PageHeader title="Equipe" subtitle="Cada funcionário tem login próprio. O plano libera os módulos; o papel define o que cada um pode fazer."
        actions={<><LimitMeter limitKey="max_employees" />{canManage && <Button onClick={openInvite}>Adicionar funcionário</Button>}</>} />
      {stale && <StaleDataAlert title="Não foi possível atualizar a equipe" message={stale} onRetry={retry} />}
      <div className="inline-flex rounded-control border border-stone-300 bg-white p-1 text-sm">
        {(['members', 'roles'] as const).map((k) => <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={cn('rounded-md px-3 py-1', tab === k ? 'bg-ink text-white' : '')}>{k === 'members' ? 'Funcionários' : 'Papéis e permissões'}</button>)}
      </div>
      {tab === 'members' ? (
        <div className="space-y-4">
          {canManage && <TeamHowItWorks origin={origin} />}
          {others.length === 0 ? (
            <Empty icon={Users} title="Nenhum funcionário ainda"
              action={canManage && <Button onClick={openInvite}>Adicionar o primeiro funcionário</Button>}>
              Adicione atendentes, cozinheiros e entregadores. Cada um entra com o próprio e-mail e vê só o que a função permite.
            </Empty>
          ) : (
            <Table head={['Nome', 'Papel', 'Status', 'Desde', '']}>
              {members.data?.map((m) => (
                <tr key={m.id}>
                  <td className="px-3 py-2">{m.display_name ?? profiles.data?.find((p) => p.id === m.user_id)?.full_name ?? m.user_id.slice(0, 8)} {m.is_owner && <Badge tone="orange">proprietário</Badge>}</td>
                  <td className="px-3 py-2">{canManage && !m.is_owner ? (
                    <Select aria-label="Papel" value={m.role_id} className="w-44" disabled={busy !== null} aria-busy={busy === `member:${m.id}` || undefined}
                      onChange={(e) => memberAction(m, 'Papel alterado', { p_role_id: e.target.value })}>
                      {choices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>) : roleName(m.role_id)}</td>
                  <td className="px-3 py-2">{m.status === 'active' ? <Badge tone="green">ativo</Badge> : <Badge tone="red">revogado</Badge>}</td>
                  <td className="px-3 py-2 text-xs">{dateTime(m.created_at)}</td>
                  <td className="px-3 py-2 text-right">{canManage && !m.is_owner && (m.status === 'active'
                    ? <Button variant="ghost" loading={busy === `member:${m.id}`} disabled={busy !== null} onClick={async () => { if (await confirmAction({ title: 'Revogar acesso?', message: 'O funcionário perde o acesso ao painel imediatamente.', confirmLabel: 'Revogar acesso', tone: 'danger' })) await memberAction(m, 'Acesso revogado', { p_status: 'revoked' }) }}>Revogar</Button>
                    : <Button variant="ghost" loading={busy === `member:${m.id}`} disabled={busy !== null} onClick={() => memberAction(m, 'Acesso reativado', { p_status: 'active' })}>Reativar</Button>)}</td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {!t.hasFeature('custom_permissions') && <LockedFeature feature="custom_permissions" title="Editar permissões e criar papéis" />}
          {canRoles && <Button onClick={() => setEditRole({ role: {}, keys: new Set() })}>Novo papel</Button>}
          {(perms.error && !perms.data) || (rp.error && !rp.data)
            ? <LoadError title="Não foi possível carregar as permissões" message={perms.error ?? rp.error} onRetry={() => Promise.all([perms.reload(), rp.reload()])} />
            : (
              <div className="grid gap-4 md:grid-cols-2">
                {roles.data?.map((r) => {
                  const keys = r.base_role === 'owner' ? (perms.data ?? []).map((p) => p.key) : (rp.data ?? []).filter((x) => x.role_id === r.id).map((x) => x.permission_key)
                  return (
                    <Card key={r.id} title={<span>{r.name} {r.is_system ? <Badge>padrão</Badge> : <Badge tone="violet">personalizado</Badge>}</span>}
                      actions={canRoles && r.base_role !== 'owner' && <Button variant="ghost" onClick={() => setEditRole({ role: r, keys: new Set(keys) })}>Editar</Button>}>
                      <p className="text-xs text-stone-500">{r.base_role === 'owner' ? 'Acesso total aos recursos liberados pelo plano.' : r.description}</p>
                      <p className="mt-2 text-xs text-stone-700">{keys.length} permissões</p>
                    </Card>
                  )
                })}
              </div>
            )}
        </div>
      )}

      {invite && (
        <Modal open wide onClose={closeInvite} title="Adicionar funcionário"
          footer={<>
            <Button variant="secondary" onClick={closeInvite} disabled={busy === 'invite'}>Cancelar</Button>
            <Button onClick={sendInvite} loading={busy === 'invite'} disabled={!inviteValid}>Adicionar</Button>
          </>}>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (inviteValid) void sendInvite() }}>
            {choices.length ? <RolePicker roles={choices} value={invite.role_id} onChange={(id) => setInvite({ ...invite, role_id: id })} disabled={busy === 'invite'} />
              : <Alert tone="warning" title="Nenhuma função disponível">Crie um papel em "Papéis e permissões" antes de adicionar alguém.</Alert>}
            {chosen && (
              <RolePermissions items={permsOf(chosen.id)}
                manageHint={canRoles ? 'Para mudar o que esta função pode fazer, use a aba "Papéis e permissões".' : 'As permissões das funções são definidas pelo proprietário.'} />
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome"><Input value={invite.name} autoComplete="off" onChange={(e) => setInvite({ ...invite, name: e.target.value })} /></Field>
              <Field label="E-mail de login" hint="É com este e-mail que a pessoa entra. Se ainda não tiver conta, enviamos um convite.">
                <Input type="email" inputMode="email" autoCapitalize="none" spellCheck={false} required value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
              <Field label="WhatsApp do funcionário (opcional)" hint="Só para abrir a conversa com a mensagem de acesso. Não é salvo na equipe.">
                <Input type="tel" inputMode="tel" autoComplete="off" value={invite.phone} onChange={(e) => setInvite({ ...invite, phone: e.target.value })} /></Field>
            </div>
            {inviteError && <Alert tone="danger" title="Não foi possível adicionar">{inviteError} Nada foi alterado.</Alert>}
            <button type="submit" hidden />
          </form>
        </Modal>
      )}
      {added && (
        <Modal open wide onClose={() => setAdded(null)} title="Acesso do funcionário"
          footer={<>
            <Button variant="secondary" onClick={openInvite}>Adicionar outro</Button>
            <Button onClick={() => setAdded(null)}>Concluir</Button>
          </>}>
          <AccessCard phone={added.form.phone} onCopy={(text) => notify.copy(text, { kind: 'access_message', success: 'Mensagem de acesso copiada', failure: 'Não foi possível copiar' })}
            info={{ kind: added.kind, name: added.form.name.trim(), email: added.form.email, roleName: added.roleName, storeName: t.tenant.name, origin }}
            note={added.baseRole === 'courier' && (
              <Alert tone="info" title="Último passo para entregadores">
                {courierLinked ? 'Cadastro de entregador criado e ligado a este acesso. As entregas atribuídas a ele aparecem em "Minhas entregas".'
                  : <>Para receber entregas, o acesso precisa estar ligado a um cadastro de entregador.{' '}
                    {canCouriers && added.memberId
                      ? <Button variant="secondary" className="mt-2" loading={busy === 'courier'} disabled={busy !== null} onClick={linkCourier}>Criar cadastro de entregador</Button>
                      : <Link to={`/app/${t.tenant.slug}/entregas`} className="font-medium underline">Ligar em Entregas</Link>}</>}
              </Alert>
            )} />
        </Modal>
      )}
      {editRole && (
        <Modal open wide onClose={() => { if (busy !== 'role') setEditRole(null) }} title={editRole.role.id ? `Permissões — ${editRole.role.name}` : 'Novo papel'} footer={<Button onClick={saveRole} loading={busy === 'role'}>Salvar</Button>}>
          {!editRole.role.id && <Field label="Nome do papel"><Input value={editRole.role.name ?? ''} onChange={(e) => setEditRole({ ...editRole, role: { ...editRole.role, name: e.target.value } })} /></Field>}
          <div className="grid gap-4 sm:grid-cols-2">
            {modules.map((mod) => (
              <fieldset key={mod} className="rounded-control border border-line p-3">
                <legend className="px-1 text-xs font-semibold uppercase text-stone-500">{mod}</legend>
                {perms.data?.filter((p) => p.module === mod).map((p) => {
                  const planOk = !p.feature_key || t.hasFeature(p.feature_key)
                  return (
                    <label key={p.key} className="flex items-center gap-2 py-0.5 text-sm">
                      <input type="checkbox" className="accent-stone-900" checked={editRole.keys.has(p.key)}
                        onChange={(e) => { const k = new Set(editRole.keys); if (e.target.checked) k.add(p.key); else k.delete(p.key); setEditRole({ ...editRole, keys: k }) }} />
                      <span className={planOk ? '' : 'text-stone-500'}>{p.description}</span>{!planOk && <Badge tone="amber">fora do plano</Badge>}
                    </label>
                  )
                })}
              </fieldset>
            ))}
          </div>
          <p className="text-xs text-stone-500">Permissões de módulos fora do plano ficam sem efeito até o upgrade.</p>
        </Modal>
      )}
    </div>
  )
}
