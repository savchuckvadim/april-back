import type { CallPassport } from '../services/call-context-builder.service';
import type { CallPassportHistoryItem } from '../services/call-context-history.types';

/**
 * Подставки паспорта звонка для тестов истории прошлых звонков: полный
 * паспорт (CRM недоступна — certainty naked) и элемент истории.
 */

/** Полный паспорт «naked» с переопределениями. */
export function makePassport(
    overrides: Partial<CallPassport> = {},
): CallPassport {
    return {
        certainty: 'naked',
        entityType: 'deal',
        entityId: 555,
        stageId: null,
        categoryId: null,
        stageTitle: null,
        categoryTitle: null,
        dealCategoryCode: null,
        dealStageCode: null,
        callTypePrior: null,
        leadStatusId: null,
        leadStatusTitle: null,
        leadWorkKind: null,
        contactPosition: null,
        contactName: null,
        crmNotes: null,
        crmCompanyId: null,
        crmContactId: null,
        companyTitle: null,
        companyNotes: null,
        opHistory: [],
        ownOrgNames: [],
        direction: null,
        identity: [],
        history: [],
        ...overrides,
    };
}

/** Элемент истории: номер расшифровки и резюме (без исхода и шага). */
export function historyItem(
    transcriptionId: string | undefined,
    resume: string,
): CallPassportHistoryItem {
    return {
        ...(transcriptionId === undefined ? {} : { transcriptionId }),
        startedAt: '2026-08-01T09:00:00.000Z',
        resume,
        outcome: null,
        nextStep: null,
    };
}

/** Записи разговора для отсева: номера расшифровок. */
export function conversationOf(...ids: number[]): {
    records: { transcriptionId: number }[];
} {
    return { records: ids.map(transcriptionId => ({ transcriptionId })) };
}
