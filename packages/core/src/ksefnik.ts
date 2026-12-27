import type {
  BankStatementInfo,
  BankTransaction,
  FetchInvoicesOpts,
  Invoice,
  KsefAdapter,
  KsefnikConfig,
  KsefPlugin,
  ReconciliationReport,
  SaveResult,
  SendInvoiceInput,
  SendInvoiceResult,
  Storage,
  UpoResult,
} from '@ksefnik/shared'
import { KsefnikError } from '@ksefnik/shared'
import { parseBankStatements } from './bank/index.js'
import type { ParseBankStatementsOpts } from './bank/index.js'
import { applyFaXml } from './fa/index.js'
import { runPipeline } from './matching/pipeline.js'
import { loadPlugin } from './plugins/loader.js'
import { PluginRegistry } from './plugins/registry.js'
import { buildMonthReport, monthWindow } from './report/index.js'
import type { MonthReport } from './report/index.js'
import { InMemoryStorage } from './storage/index.js'
import { validateInvoices } from './validation/engine.js'
import type { ValidationReport } from './validation/engine.js'
import { allRules } from './validation/rules/index.js'

export interface CreateKsefnikOpts {
  config: KsefnikConfig
  adapter?: KsefAdapter
  storage?: Storage
}

export interface BankImportResult extends SaveResult {
  statements: BankStatementInfo[]
  transactions: BankTransaction[]
}

class InvoiceNamespace {
  constructor(
    private readonly adapter: KsefAdapter | undefined,
    private readonly storage: Storage,
  ) {}

  private requireAdapter(): KsefAdapter {
    if (!this.adapter) throw new KsefnikError('NO_ADAPTER', 'No KSeF adapter configured')
    return this.adapter
  }

  async fetch(opts: FetchInvoicesOpts): Promise<Invoice[]> {
    const invoices = await this.requireAdapter().fetchInvoices(opts)
    await this.storage.saveInvoices(invoices)
    return invoices
  }

  /** Returns the invoice with its XML, downloading the document when it is missing. */
  async getDocument(ksefReference: string): Promise<Invoice & { rawXml: string }> {
    const [stored] = await this.storage.getInvoices({ ksefReference })
    if (!stored) {
      throw new KsefnikError(
        'INVOICE_UNKNOWN',
        `Invoice ${ksefReference} is not stored; synchronise its date range first`,
      )
    }
    if (stored.rawXml) return { ...stored, rawXml: stored.rawXml }
    const xml = await this.requireAdapter().fetchInvoiceXml(ksefReference)
    const complete = applyFaXml(stored, xml)
    await this.storage.saveInvoices([complete])
    return { ...complete, rawXml: xml }
  }

  async send(input: SendInvoiceInput): Promise<SendInvoiceResult> {
    return this.requireAdapter().sendInvoice(input)
  }

  async getUpo(ksefReference: string, sessionReference: string): Promise<UpoResult> {
    return this.requireAdapter().getUpo(ksefReference, sessionReference)
  }

  async list(): Promise<Invoice[]> {
    return this.storage.getInvoices()
  }
}

class BankNamespace {
  constructor(private readonly storage: Storage) {}

  /** Pass the bytes of the file: Polish banks still use CP852 and Windows-1250. */
  async import(
    content: string | Uint8Array,
    opts?: ParseBankStatementsOpts,
  ): Promise<BankImportResult> {
    const parsed = parseBankStatements(content, opts)
    const transactions = parsed.flatMap((statement) => statement.transactions)
    const statements = parsed.map(({ transactions: entries, ...header }) => ({
      ...header,
      transactionCount: entries.length,
    }))
    const saved = await this.storage.saveTransactions(transactions)
    await this.storage.saveStatements(statements)
    return { ...saved, statements, transactions }
  }

  async list(): Promise<BankTransaction[]> {
    return this.storage.getTransactions()
  }
}

class ReconciliationNamespace {
  constructor(
    private readonly registry: PluginRegistry,
    private readonly storage: Storage,
    private readonly config: KsefnikConfig,
  ) {}

  /** Matches the given records, honouring decisions stored by `decide`. */
  async run(invoices: Invoice[], transactions: BankTransaction[]): Promise<ReconciliationReport> {
    const enabled = this.config.reconciliation?.enabledPasses
    const passes = this.registry
      .getPasses()
      .filter((pass) => enabled === undefined || enabled.includes(pass.name))
    const report = await runPipeline(invoices, transactions, passes, {
      ownNip: this.config.nip,
      minConfidence: this.config.reconciliation?.minConfidence,
      decisions: await this.storage.getMatchDecisions(),
    })
    await this.storage.saveReport(report)
    return report
  }

  /** Records a person's decision; it applies to every later run. */
  async decide(invoiceId: string, transactionId: string, confirmed: boolean): Promise<void> {
    await this.storage.saveMatchDecision({
      invoiceId,
      transactionId,
      confirmed,
      decidedAt: new Date().toISOString(),
    })
  }

  /**
   * Compares one month of invoices and bank movements. Neighbouring months take
   * part in matching, because invoices are often paid in the next month.
   */
  async month(month: string): Promise<MonthReport> {
    const window = monthWindow(month)
    const [invoices, transactions, statements] = await Promise.all([
      this.storage.getInvoices(window.matching),
      this.storage.getTransactions(window.matching),
      this.storage.getStatements(),
    ])
    const report = await this.run(invoices, transactions)
    return buildMonthReport({
      month,
      ownNip: this.config.nip,
      invoices,
      transactions,
      statements,
      matches: report.matched,
      decisions: await this.storage.getMatchDecisions(),
    })
  }
}

class ValidationNamespace {
  validate(invoices: Invoice[]): ValidationReport[] {
    return validateInvoices(invoices, allRules)
  }
}

class PluginsNamespace {
  constructor(private readonly registry: PluginRegistry) {}

  register(plugin: KsefPlugin): void {
    this.registry.register(plugin)
  }

  async load(name: string): Promise<KsefPlugin | null> {
    const plugin = await loadPlugin(name)
    if (plugin) this.registry.register(plugin)
    return plugin
  }

  list(): KsefPlugin[] {
    return this.registry.list()
  }
}

export class Ksefnik {
  readonly config: KsefnikConfig
  readonly invoices: InvoiceNamespace
  readonly bank: BankNamespace
  readonly reconciliation: ReconciliationNamespace
  readonly validation: ValidationNamespace
  readonly plugins: PluginsNamespace
  readonly storage: Storage

  constructor(opts: CreateKsefnikOpts) {
    const storage = opts.storage ?? new InMemoryStorage()
    const registry = new PluginRegistry()

    this.config = opts.config
    this.storage = storage
    this.invoices = new InvoiceNamespace(opts.adapter, storage)
    this.bank = new BankNamespace(storage)
    this.reconciliation = new ReconciliationNamespace(registry, storage, opts.config)
    this.validation = new ValidationNamespace()
    this.plugins = new PluginsNamespace(registry)
  }
}

export function createKsefnik(opts: CreateKsefnikOpts): Ksefnik {
  return new Ksefnik(opts)
}
