import { Injectable, NotFoundException } from '@nestjs/common';
import {
    EventReportJournalEntry,
    EventReportJournalStore,
} from '@lib/event-report-flow';
import type { EventReportJournalListDto } from '../dto/event-report-journal.dto';
import { toJournalRow } from '../lib/event-report-journal-row';
import { EVENT_REPORT_JOURNAL_MESSAGE } from '../lib/event-report-journal.messages';

/**
 * Чтение журнала отчётов для админки: список упавших за 3 дня и отчёт
 * целиком. Журнал пишет event-sales (@lib/event-report-flow).
 */
@Injectable()
export class EventReportJournalReadService {
    constructor(private readonly journal: EventReportJournalStore) {}

    async listFailed(domain?: string): Promise<EventReportJournalListDto> {
        const entries = await this.journal.listFailed(domain);
        const items = entries.map(toJournalRow);
        return { items, total: items.length };
    }

    async entry(
        domain: string,
        operationId: string,
    ): Promise<EventReportJournalEntry> {
        const entry = await this.journal.read(domain, operationId);
        if (!entry) {
            throw new NotFoundException(EVENT_REPORT_JOURNAL_MESSAGE.notFound);
        }
        return entry;
    }
}
