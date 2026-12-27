import type { ValidationRule, ValidationResult } from '../rule.js'
import type { Invoice } from '@ksefnik/shared'

/** 99 999 999.99 in minor units. */
const MAX_AMOUNT = 9_999_999_999

export const amountMaxRule: ValidationRule = {
  name: 'amount-max',
  validate(invoice: Invoice): ValidationResult[] {
    return [
      {
        valid: invoice.grossAmount <= MAX_AMOUNT,
        rule: 'amount-max',
        field: 'grossAmount',
        message:
          invoice.grossAmount > MAX_AMOUNT
            ? 'Gross amount exceeds maximum (99 999 999.99)'
            : undefined,
        value: invoice.grossAmount,
      },
    ]
  },
}
