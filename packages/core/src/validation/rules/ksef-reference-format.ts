import { isValidKsefNumber } from '@ksefnik/shared'
import type { Invoice } from '@ksefnik/shared'
import type { ValidationRule, ValidationResult } from '../rule.js'

export const ksefReferenceFormatRule: ValidationRule = {
  name: 'ksef-reference-format',
  validate(invoice: Invoice): ValidationResult[] {
    if (!invoice.ksefReference) return [{ valid: true, rule: 'ksef-reference-format' }]
    const valid = isValidKsefNumber(invoice.ksefReference)
    return [
      {
        valid,
        rule: 'ksef-reference-format',
        field: 'ksefReference',
        message: valid
          ? undefined
          : `Invalid KSeF number (format or checksum): ${invoice.ksefReference}`,
        value: invoice.ksefReference,
      },
    ]
  },
}
