import type {
    TranscriptionConversationCandidate,
    TranscriptionConversationQuery,
    TranscriptionPipelineView,
} from '@lib/call-lib';
import type { ModelHandler } from './conversation-model.fixture';
import {
    DOMAIN,
    at,
    makeConversationService,
    makeRow,
    otherEntityMode,
    type spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * Общее у тестов теневого режима перезвона из другой карточки: записи
 * сделки и контакта, строки журнала, результат resolve строкой и подмена
 * теневого запроса соседей. Тень идёт без ожидания — тесты ждут её явно
 * (service.shadowsSettled).
 */

/** Служба и всё, что в неё подставлено. */
export type ServiceFixture = ReturnType<typeof makeConversationService>;

/** Первая запись (сделка) кончается на 60-й секунде; вторая — через `gapMin` минут. */
export const afterMinutes = (gapMin: number): Date => at(60 + gapMin * 60);

/** Запись в карточке контакта 55. */
export const contactRow = (
    id: number,
    startedAt: Date,
): TranscriptionPipelineView =>
    makeRow(id, {
        entityType: 'contact',
        entityId: '55',
        callStartedAt: startedAt,
    });

/** Перезвон из карточки контакта через `gapMin` минут после конца первой записи. */
export const contactCallback = (gapMin: number) => [
    makeRow(1),
    contactRow(2, afterMinutes(gapMin)),
];

/** Две записи сделки и сразу за ними запись контакта. */
export const dealDealContact = () => [
    makeRow(1),
    makeRow(2, { callStartedAt: afterMinutes(2) }),
    contactRow(3, at(360)),
];

/** Сделка 0–5 мин, контакт 7–12, снова сделка с 24-й. */
export const dealContactDeal = () => [
    makeRow(1, { durationSec: '300' }),
    makeRow(2, {
        entityType: 'contact',
        entityId: '55',
        callStartedAt: at(420),
        durationSec: '300',
    }),
    makeRow(3, { callStartedAt: at(1440), durationSec: '300' }),
];

/** Строки журнала склейки (уровня log). */
export const conversationLines = (log: ReturnType<typeof spyOnServiceLog>) =>
    log.log.mock.calls
        .map(([line]) => String(line))
        .filter(line => line.startsWith('Разговор из нескольких записей'));

/** Строки журнала теневой проверки. */
export const shadowLines = (log: ReturnType<typeof spyOnServiceLog>) =>
    conversationLines(log).filter(line => line.includes('теневая проверка'));

/** resolve и затем — завершение запущенной им теневой проверки. */
export async function resolveSettled(
    fixture: ServiceFixture,
    anchorId: number,
) {
    const found = await fixture.service.resolve(DOMAIN, anchorId);
    await fixture.service.shadowsSettled();

    return found;
}

/**
 * Результат resolve в режиме `mode` на тех же входах — строкой, байт в байт.
 * Строка снимается сразу после resolve; тень потом дожидается, чтобы не
 * пережить тест.
 */
export async function resolvedAs(
    mode: 'off' | 'shadow',
    rows: readonly TranscriptionPipelineView[],
    anchorId: number,
    handler: ModelHandler,
    breakShadow?: (fixture: ServiceFixture) => void,
): Promise<string> {
    const fixture = makeConversationService({
        rows,
        settings: otherEntityMode(mode),
        handler,
    });
    breakShadow?.(fixture);
    const result = JSON.stringify(
        await fixture.service.resolve(DOMAIN, anchorId),
    );
    await fixture.service.shadowsSettled();

    return result;
}

/** Теневой запрос соседей (по всем сущностям менеджера) отвечает `answer`. */
export function replaceManagerQuery(
    fixture: ServiceFixture,
    answer: () => Promise<TranscriptionConversationCandidate[]>,
): void {
    const original = fixture.findConversationCandidates.getMockImplementation();
    fixture.findConversationCandidates.mockImplementation(
        (domain: string, query: TranscriptionConversationQuery) =>
            query.entity === null ? answer() : original!(domain, query),
    );
}

/** Теневой запрос соседей падает. */
export const failManagerQuery = (fixture: ServiceFixture): void =>
    replaceManagerQuery(fixture, () =>
        Promise.reject(new Error('база недоступна')),
    );

/** Чтение строки записи 3 — контакта, её читает только тень — падает сбоем хранилища. */
export const failContactRead = (fixture: ServiceFixture): void => {
    const original = fixture.findPipelineById.getMockImplementation();
    fixture.findPipelineById.mockImplementation((id: string) =>
        id === '3'
            ? Promise.reject(new Error('соединение сброшено'))
            : original!(id),
    );
};
