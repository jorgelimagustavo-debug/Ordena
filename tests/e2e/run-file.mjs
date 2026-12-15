#!/usr/bin/env node
// npm run test:e2e:file -- <arquivo|trecho do nome> [opções do Playwright]
// Ex.: npm run test:e2e:file -- tests/e2e/ui.spec.ts --project=iphone-13
//      npm run test:e2e:file -- nav.spec.ts -g "MASTER"
// Exige ao menos um arquivo ou filtro: para rodar tudo use npm run test:e2e.
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
if (!args.some((a) => !a.startsWith('-')) && !args.some((a) => a === '-g' || a.startsWith('--grep'))) {
  console.error('Informe o arquivo ou um filtro. Ex.: npm run test:e2e:file -- tests/e2e/ui.spec.ts --project=desktop')
  process.exit(2)
}
const r = spawnSync('npx', ['playwright', 'test', ...args], { stdio: 'inherit' })
process.exit(r.status ?? 1)
