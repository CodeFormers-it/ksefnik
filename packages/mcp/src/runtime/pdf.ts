import { createHash } from 'node:crypto'
import type { Invoice, KsefnikConfig } from '@ksefnik/shared'

const QR_HOST: Record<KsefnikConfig['environment'], string> = {
  production: 'https://qr.ksef.mf.gov.pl',
  demo: 'https://qr-demo.ksef.mf.gov.pl',
  test: 'https://qr-test.ksef.mf.gov.pl',
}

/** Link behind QR code I: lets anyone check the invoice in KSeF. */
export function verificationUrl(
  invoice: Pick<Invoice, 'sellerNIP' | 'issueDate'>,
  xml: string,
  environment: KsefnikConfig['environment'],
): string {
  const [year, month, day] = invoice.issueDate.split('-')
  const hash = createHash('sha256').update(xml, 'utf8').digest('base64url')
  return `${QR_HOST[environment]}/invoice/${invoice.sellerNIP}/${day}-${month}-${year}/${hash}`
}

/** Visualisation in the layout published by the Ministry of Finance, rendered locally. */
export async function renderInvoicePdf(
  invoice: Invoice & { rawXml: string; ksefReference: string },
  environment: KsefnikConfig['environment'],
): Promise<Uint8Array> {
  // Loaded on demand: the renderer with its fonts is several megabytes.
  const { generateInvoicePdf } = await import('ksef-pdf-generator')
  return generateInvoicePdf(invoice.rawXml, {
    ksef_number: invoice.ksefReference,
    accepted_date: invoice.ksefAcceptedAt ? new Date(invoice.ksefAcceptedAt) : undefined,
    verification_url: verificationUrl(invoice, invoice.rawXml, environment),
  })
}
