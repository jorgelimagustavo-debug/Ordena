import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/** Usuário faz parte da gestão do NEXA MASTER (admin ou acompanhamento)? null enquanto consulta. Só exibição: o banco decide. */
export function useNexaMaster(enabled: boolean): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    supabase.rpc('nexa_admin_whoami').then(({ data }) => { if (live) setOk(Boolean((data as { is_viewer?: boolean } | null)?.is_viewer)) },
      () => { if (live) setOk(false) })
    return () => { live = false }
  }, [enabled])
  return enabled ? ok : null
}
