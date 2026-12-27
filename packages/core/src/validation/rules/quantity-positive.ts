import type { ValidationRule, ValidationResult } from '../rule.js'
import type { Invoice } from '@ksefnik/shared'

export const quantityPositiveRule: ValidationRule = {
  name: 'quantity-positive',
  validate(invoice: Invoice): ValidationResult[] {
    if (!invoice.lineItems?.length) return [{ valid: true, rule: 'quantity-positive' }]

    // A correction lists differences, or the state before and after.
    const isCorrection = invoice.grossAmount < 0 || /kor/i.test(invoice.invoiceType ?? '')
    const results: ValidationResult[] = []
    for (const item of invoice.lineItems) {
      if (item.quantity === undefined) continue
      const valid = item.quantity > 0 || isCorrection
      results.push({
        valid,
        rule: 'quantity-positive',
        field: `lineItems[${item.lineNumber}].quantity`,
        message: !valid ? `Quantity must be positive: ${item.quantity}` : undefined,
        value: item.quantity,
      })
    }

    return results.length > 0 ? results : [{ valid: true, rule: 'quantity-positive' }]
  },
}
