// Gera os HTMLs dos e-mails do Supabase Auth a partir de src/lib/emailTemplates.ts.
// Uso: node scripts/build-email-templates.mjs  (grava em supabase/templates/<tipo>.html)
import { writeFileSync, mkdirSync } from 'node:fs'
import { EMAIL_KINDS, EMAILS, renderEmail } from '../src/lib/emailTemplates.ts'

mkdirSync('supabase/templates', { recursive: true })
for (const kind of EMAIL_KINDS) {
  writeFileSync(`supabase/templates/${kind}.html`, renderEmail(kind))
  console.log(`${kind}.html  ·  ${EMAILS[kind].panel}  ·  ${EMAILS[kind].subject}`)
}
