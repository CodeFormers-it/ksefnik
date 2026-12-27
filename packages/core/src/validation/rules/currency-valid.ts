import type { ValidationRule, ValidationResult } from '../rule.js'
import type { Invoice } from '@ksefnik/shared'

export const currencyValidRule: ValidationRule = {
  name: 'currency-valid',
  validate(invoice: Invoice): ValidationResult[] {
    const valid = /^[A-Z]{3}$/.test(invoice.currency)
    return [
      {
        valid,
        rule: 'currency-valid',
        field: 'currency',
        message: valid ? undefined : `Currency must be an ISO 4217 code: ${invoice.currency}`,
        value: invoice.currency,
      },
    ]
  },
}
