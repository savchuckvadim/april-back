import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { KonstructorInvoiceService } from '../services/konstructor-invoice.service';
import {
    InvoicesIssuedEvent,
    KONSTRUCTOR_INVOICES_ISSUED,
} from '../events/invoice-issued.event';

/**
 * Слушатель события «счета выданы»: пишет строки журнала. `async: true` —
 * генерация не ждёт журнал, ответ менеджеру уходит сразу. Ошибки сервис
 * гасит сам (предупреждение в лог), здесь их нет.
 */
@Injectable()
export class InvoicesIssuedListener {
    private readonly logger = new Logger(InvoicesIssuedListener.name);

    constructor(private readonly invoices: KonstructorInvoiceService) {}

    @OnEvent(KONSTRUCTOR_INVOICES_ISSUED, { async: true })
    async handle(event: InvoicesIssuedEvent): Promise<void> {
        this.logger.log(
            `${event.domain}: событие «счета выданы» получено (сделка ${event.dealId}, счетов ${event.invoices.length})`,
        );
        await this.invoices.registerIssuedEvent(event);
    }
}
