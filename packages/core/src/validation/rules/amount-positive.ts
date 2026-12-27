import type { ValidationRule, ValidationResult } from '../rule.js'
import type { Invoice } from '@ksefnik/shared'

export const amountPositiveRule: ValidationRule = {
  name: 'amount-positive',
  validate(invoice: Invoice): ValidationResult[] {
    // A correction may lower the amount or leave it unchanged.
    const valid = invoice.grossAmount > 0 || /^kor/i.test(invoice.invoiceType ?? '')
    return [
      {
        valid,
        rule: 'amount-positive',
        field: 'grossAmount',
        message: valid ? undefined : 'Gross amount must be positive',
        value: invoice.grossAmount,
      },
    ]
  },
}
