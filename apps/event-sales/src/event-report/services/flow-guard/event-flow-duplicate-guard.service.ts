import { Injectable } from '@nestjs/common';
import {
    EventFlowSettle,
    EventFlowSubjectLockService,
} from '@lib/event-report-flow';
import { EventSalesFlowDto } from '../../dto/event-sale-flow/event-sales-flow.dto';
import { eventFlowSubjectOf } from './event-flow-subject';

/**
 * Гард повторной отправки отчёта: второй отчёт по тому же предмету (дело,
 * итог по сделке — см. {@link eventFlowSubjectOf}), пока первый в очереди,
 * выполняется или выполнен минуты назад, получает 409 с понятным текстом.
 *
 * Сам замок — {@link EventFlowSubjectLockService} в @lib/event-report-flow
 * (им же занимает дело «Повторить» из админки); здесь — предмет из отчёта.
 */
@Injectable()
export class EventFlowDuplicateGuardService {
    constructor(private readonly lock: EventFlowSubjectLockService) {}

    /** Занять предмет отчёта за операцией или отказать (409). */
    async claim(dto: EventSalesFlowDto, operationId: string): Promise<void> {
        await this.lock.claim(dto.domain, eventFlowSubjectOf(dto), operationId);
    }

    /**
     * Отчёт закончился: выполнен — замок живёт ещё 10 минут, упал — снят.
     * Ошибки замка отчёт не роняют.
     */
    async settle(
        dto: EventSalesFlowDto,
        operationId: string,
        outcome: EventFlowSettle,
    ): Promise<void> {
        await this.lock.settle(
            dto.domain,
            eventFlowSubjectOf(dto),
            operationId,
            outcome,
        );
    }
}
