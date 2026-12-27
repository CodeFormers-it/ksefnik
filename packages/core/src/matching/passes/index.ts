import type { ReconciliationPass } from '@ksefnik/shared'
import { collectivePass } from './collective.pass.js'
import { exactPass } from './exact.pass.js'
import { fuzzyPass } from './fuzzy.pass.js'
import { invoiceRefPass } from './invoice-ref.pass.js'
import { ksefRefPass } from './ksef-ref.pass.js'
import { partialPass } from './partial.pass.js'
import { proximityPass } from './proximity.pass.js'

export {
  collectivePass,
  exactPass,
  fuzzyPass,
  invoiceRefPass,
  ksefRefPass,
  partialPass,
  proximityPass,
}

export const defaultPasses: ReconciliationPass[] = [
  ksefRefPass,
  exactPass,
  invoiceRefPass,
  fuzzyPass,
  collectivePass,
  partialPass,
  proximityPass,
]
