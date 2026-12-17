export { InvoiceNumberGuardModule } from './invoice-number-guard.module';
export {
    InvoiceNumberGuardService,
    INVOICE_NUMBER_DEAL_FIELD,
    type DealNumberWrite,
    type InvoiceJournalContext,
    type InvoiceNumberDecision,
    type InvoiceNumberRequest,
} from './services/invoice-number-guard.service';
export {
    findNumberConflicts,
    type InvoiceNumberConflict,
} from './lib/find-number-conflicts';
