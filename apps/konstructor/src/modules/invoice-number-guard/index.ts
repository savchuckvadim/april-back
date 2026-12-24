export { InvoiceNumberGuardModule } from './invoice-number-guard.module';
export {
    ALLOCATED_NUMBER_SOURCE,
    InvoiceNumberGuardService,
    INVOICE_NUMBER_DEAL_FIELD,
    type AllocatedInvoiceNumber,
    type AllocatedNumberSource,
    type DealNumberWrite,
    type InvoiceAllocationRequest,
    type InvoiceJournalContext,
    type InvoiceNumberDecision,
    type InvoiceNumberRequest,
} from './services/invoice-number-guard.service';
export {
    findNumberConflicts,
    type InvoiceNumberConflict,
} from './lib/find-number-conflicts';
