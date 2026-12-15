/** Copia para a área de transferência; em navegadores sem a API (ou sem permissão), usa a seleção de texto. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* segue para o modo antigo */ }
  try {
    const el = document.createElement('textarea')
    el.value = text; el.setAttribute('readonly', ''); el.style.position = 'fixed'; el.style.opacity = '0'
    document.body.appendChild(el); el.select()
    const ok = document.execCommand('copy'); el.remove(); return ok
  } catch { return false }
}
