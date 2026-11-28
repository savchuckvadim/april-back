import { CallContextBuilderService } from '../services/call-context-builder.service';
import type { HistoryAiRecord } from '../services/call-context-history-result.util';
import type { HistoryRow } from '../services/call-context-history.util';

/** Общие подставки тестов истории прошлых звонков в паспорте. */

export const DOMAIN = 'test.bitrix24.ru';

/** Текущий звонок: сделка 555, расшифровка 115. */
export const currentRow = {
    id: '115',
    domain: DOMAIN,
    activityId: '901',
    entityType: 'deal',
    entityId: '555',
    callStartedAt: new Date('2026-08-05T10:00:00Z'),
    text: 'текст',
};

/**
 * Построитель паспорта с одной живой частью — историей: CRM недоступна
 * (паспорт naked), хранилище и ais отдают заданные строки и записи.
 */
export function makeBuilder(options: {
    previous?: HistoryRow[];
    records?: HistoryAiRecord[];
    recordsError?: boolean;
}) {
    const transcriptionStore = {
        findRecentByEntity: jest.fn().mockResolvedValue(options.previous ?? []),
    };
    const aiService = {
        findByTranscriptionIds: options.recordsError
            ? jest.fn().mockRejectedValue(new Error('db down'))
            : jest.fn().mockResolvedValue(options.records ?? []),
    };
    const service = new CallContextBuilderService(
        {
            init: jest.fn().mockRejectedValue(new Error('portal down')),
        } as never,
        transcriptionStore as never,
        aiService as never,
        {
            getClient: () => ({
                get: jest.fn().mockResolvedValue(null),
                set: jest.fn().mockResolvedValue('OK'),
            }),
        } as never,
        { resolve: jest.fn() } as never,
        {
            resolve: jest.fn().mockResolvedValue({ ownOrgNames: [] }),
        } as never,
    );

    return { service, transcriptionStore, aiService };
}
