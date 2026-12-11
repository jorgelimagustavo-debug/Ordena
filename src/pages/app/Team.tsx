import { useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { parseEngineError } from '@/lib/errors'
import { dateTime } from '@/lib/format'
import { Badge, Button, Card, cn, confirmAction, Field, Input, LoadError, Modal, PageHeader, PageSkeleton, Select, Table, useToast } from '@/components/ui'
import { FeatureGate, LimitMeter, LockedFeature, useAction } from '@/components/gates'

interface Member { id: string; user_id: string; role_id: string; status: string; display_name: string | null; is_owner: boolean; created_at: string }
interface Role { id: string; key: string; name: string; description: string | null; base_role: string; is_system: boolean }
interface Perm { key: string; module: string; action: string; feature_key: string | null; description: string; sort_order: number }

export default function Team() {
  return <FeatureGate feature="employee_management" permission="employees.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const members = useData<Member[]>(() => supabase.from('tenant_users').select('*').eq('tenant_id', tid).order('created_at'), [tid])
  const roles = useData<Role[]>(() => supabase.from('roles').select('*').eq('tenant_id', tid).order('is_system', { ascending: false }).order('name'), [tid])
  const perms = useData<Perm[]>(() => supabase.from('permissions').select('*').order('sort_order'), [])
  const rp = useData<{ role_id: string; permission_key: string }[]>(() => supabase.from('role_permissions').select('role_id, permission_key').eq('tenant_id', tid), [tid])
  const profiles = useData<{ id: string; full_name: string | null }[]>(() => supabase.from('profiles').select('id, full_name'), [tid])
  const [tab, setTab] = useState<'members' | 'roles'>('members')
  const [invite, setInvite] = useState<{ email: string; role_id: string; name: string } | null>(null)
  const [editRole, setEditRole] = useState<{ role: Partial<Role>; keys: Set<string> } | null>(null)
  const canManage = t.can('employees.manage')
  const canRoles = t.can('roles.manage', 'custom_permissions')

  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.name ?? '—'
  const modules = useMemo(() => Array.from(new Set((perms.data ?? []).map((p) => p.module))), [perms.data])

  async function sendInvite() {
    if (!invite) return
    const { error } = await supabase.rpc('add_member', { p_tenant: tid, p_email: invite.email, p_role_id: invite.role_id, p_display_name: invite.name || null })
    if (error && parseEngineError(error).kind === 'generic' && /Nenhuma conta/.test(error.message)) {
      // conta inexistente: convite por e-mail via Edge Function (service_role no servidor)
      const r = await supabase.functions.invoke('staff-invite', { body: { tenant_id: tid, email: invite.email, role_id: invite.role_id, display_name: invite.name } })
      if (r.error) return toast('Não foi possível enviar o convite. Verifique se a função staff-invite está publicada.', 'error')
      toast('Convite enviado por e-mail')
    } else if (error) {
      await run(async () => ({ data: null, error }))
      return
    } else toast('Funcionário adicionado')
    setInvite(null); members.reload(); t.reload()
  }
  async function saveRole() {
    if (!editRole) return
    let id = editRole.role.id
    if (!id) {
      const r = await run(() => supabase.from('roles').insert({ tenant_id: tid, key: (editRole.role.name ?? 'papel').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').slice(0, 40),
        name: editRole.role.name, description: editRole.role.description ?? null, base_role: 'custom' }).select())
      id = (r as Role[] | undefined)?.[0]?.id
      if (!id) return
    }
    const ok = await run(() => supabase.rpc('set_role_permissions', { p_role: id, p_permissions: Array.from(editRole.keys) }), 'Permissões salvas')
    if (ok !== undefined) { setEditRole(null); roles.reload(); rp.reload() }
  }

  if ((members.error && !members.data) || (roles.error && !roles.data)) return <LoadError message={members.error ?? roles.error} onRetry={() => { members.reload(); roles.reload() }} />
  if (members.loading || roles.loading) return <PageSkeleton label="Carregando equipe…" rows={4} />
  return (
    <div className="space-y-5">
      <PageHeader title="Equipe" subtitle="Cada funcionário tem login próprio. O plano libera os módulos; o papel define o que cada um pode fazer."
        actions={<><LimitMeter limitKey="max_employees" />{canManage && <Button onClick={() => setInvite({ email: '', role_id: roles.data?.find((r) => r.key === 'attendant')?.id ?? '', name: '' })}>Adicionar funcionário</Button>}</>} />
      <div className="inline-flex rounded-control border border-stone-300 bg-white p-1 text-sm">
        {(['members', 'roles'] as const).map((k) => <button key={k} onClick={() => setTab(k)} className={cn('rounded-md px-3 py-1', tab === k ? 'bg-ink text-white' : '')}>{k === 'members' ? 'Funcionários' : 'Papéis e permissões'}</button>)}
      </div>
      {tab === 'members' ? (
        <Table head={['Nome', 'Papel', 'Status', 'Desde', '']}>
          {members.data?.map((m) => (
            <tr key={m.id}>
              <td className="px-3 py-2">{m.display_name ?? profiles.data?.find((p) => p.id === m.user_id)?.full_name ?? m.user_id.slice(0, 8)} {m.is_owner && <Badge tone="orange">proprietário</Badge>}</td>
              <td className="px-3 py-2">{canManage && !m.is_owner ? (
                <Select aria-label="Papel" value={m.role_id} className="w-44" onChange={async (e) => { await run(() => supabase.rpc('update_member', { p_member: m.id, p_role_id: e.target.value }), 'Papel alterado'); members.reload() }}>
                  {roles.data?.filter((r) => r.base_role !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>) : roleName(m.role_id)}</td>
              <td className="px-3 py-2">{m.status === 'active' ? <Badge tone="green">ativo</Badge> : <Badge tone="red">revogado</Badge>}</td>
              <td className="px-3 py-2 text-xs">{dateTime(m.created_at)}</td>
              <td className="px-3 py-2 text-right">{canManage && !m.is_owner && (m.status === 'active'
                ? <Button variant="ghost" onClick={async () => { if (await confirmAction({ title: 'Revogar acesso?', message: 'O funcionário perde o acesso ao painel imediatamente.', confirmLabel: 'Revogar acesso', tone: 'danger' })) { await run(() => supabase.rpc('update_member', { p_member: m.id, p_status: 'revoked' }), 'Acesso revogado'); members.reload(); t.reload() } }}>Revogar</Button>
                : <Button variant="ghost" onClick={async () => { await run(() => supabase.rpc('update_member', { p_member: m.id, p_status: 'active' }), 'Acesso reativado'); members.reload(); t.reload() }}>Reativar</Button>)}</td>
            </tr>
          ))}
        </Table>
      ) : (
        <div className="space-y-4">
          {!t.hasFeature('custom_permissions') && <LockedFeature feature="custom_permissions" title="Editar permissões e criar papéis" />}
          {canRoles && <Button onClick={() => setEditRole({ role: {}, keys: new Set() })}>Novo papel</Button>}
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
        </div>
      )}

      {invite && (
        <Modal open onClose={() => setInvite(null)} title="Adicionar funcionário" footer={<Button onClick={sendInvite} disabled={!invite.email || !invite.role_id}>Adicionar</Button>}>
          <Field label="Nome"><Input value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} /></Field>
          <Field label="E-mail de login" hint="Se a pessoa ainda não tiver conta, enviaremos um convite."><Input type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
          <Field label="Papel"><Select value={invite.role_id} onChange={(e) => setInvite({ ...invite, role_id: e.target.value })}>
            {roles.data?.filter((r) => r.base_role !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        </Modal>
      )}
      {editRole && (
        <Modal open wide onClose={() => setEditRole(null)} title={editRole.role.id ? `Permissões — ${editRole.role.name}` : 'Novo papel'} footer={<Button onClick={saveRole}>Salvar</Button>}>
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
