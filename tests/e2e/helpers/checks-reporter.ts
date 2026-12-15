// Totaliza as verificações nomeadas (check) por projeto, no mesmo formato da bateria antiga:
// "N/M verificações aprovadas". Serve para comparar a suíte migrada com a original antes de trocar.
import type { FullResult, Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter'

const PREFIX = '✓ '

class ChecksReporter implements Reporter {
  private byProject = new Map<string, { pass: number; fail: number }>()
  private failed: string[] = []

  onStepEnd(test: TestCase, _result: TestResult, step: TestStep) {
    if (step.category !== 'test.step' || !step.title.startsWith(PREFIX)) return
    const project = test.parent.project()?.name ?? '?'
    const file = test.location.file.split('/').pop()?.replace('.spec.ts', '') ?? '?'
    const key = `${file} · ${project}`
    const c = this.byProject.get(key) ?? { pass: 0, fail: 0 }
    if (step.error) { c.fail++; this.failed.push(`${key}: ${step.title.slice(PREFIX.length)}`) } else c.pass++
    this.byProject.set(key, c)
  }

  onEnd(result: FullResult) {
    if (!this.byProject.size) return
    let pass = 0, fail = 0
    console.log('\nVerificações por suíte e projeto:')
    for (const [k, c] of [...this.byProject].sort(([a], [b]) => a.localeCompare(b))) {
      pass += c.pass; fail += c.fail
      console.log(`  ${k}: ${c.pass}/${c.pass + c.fail}`)
    }
    for (const f of this.failed) console.log(`  ✘ ${f}`)
    console.log(`${pass}/${pass + fail} verificações aprovadas (${result.status})`)
  }

  printsToStdio() { return false }
}

export default ChecksReporter
