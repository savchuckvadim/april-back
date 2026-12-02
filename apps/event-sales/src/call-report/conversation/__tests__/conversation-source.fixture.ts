import { Logger, NotFoundException } from '@nestjs/common';
import {
    parseTranscriptionDurationSec,
    type TranscriptSegment,
    type TranscriptionConversationQuery,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { CALL_CONVERSATION_SETTING_KEYS } from '@lib/vendor-settings';
import { ConversationSourceService } from '../conversation-source.service';
import {
    fakeGateway,
    type FakeRedis,
    type ModelHandler,
} from './conversation-model.fixture';

/**
 * Подставные хранилище расшифровок и читатель настроек и сборка
 * ConversationSourceService для её тестов: настоящих запросов нет. Записи
 * строятся по номерам, а текст каждой записи содержит её номер («№2») — так
 * по тексту запроса к модели видно, какую пару спросили. Шлюз модели и Redis
 * — в conversation-model.fixture.ts.
 */

export const DOMAIN = 'test.bitrix24.ru';

/** Начало первого звонка. */
export const T0 = new Date('2026-11-20T10:00:00.000Z');

/** Момент через `sec` секунд после начала первого звонка. */
export const at = (sec: number): Date => new Date(T0.getTime() + sec * 1000);

/** Поля строки, которые тест меняет. */
export type RowOverrides = {
    [K in keyof TranscriptionPipelineView]?: TranscriptionPipelineView[K];
};

/** Текст записи: в нём есть её номер, по нему тест узнаёт пару. */
export const recordText = (id: number): string => `Запись №${id} говорит.`;

/** Запись по умолчанию: готовая, у менеджера 17 по сделке 9001, минута разговора. */
export function makeRow(
    id: number,
    over: RowOverrides = {},
): TranscriptionPipelineView {
    return {
        id: String(id),
        dedupKey: `${DOMAIN}:${id}`,
        domain: DOMAIN,
        activityId: `act-${id}`,
        callId: null,
        callStartedAt: T0,
        provider: 'yandex',
        status: 'done',
        text: recordText(id),
        segments: null,
        durationSec: '60',
        entityType: 'deal',
        entityId: '9001',
        userId: '17',
        createdAt: null,
        updatedAt: null,
        ...over,
    };
}

/** Одна реплика менеджера с метками времени. */
export const segmentsOf = (text: string): TranscriptSegment[] => [
    { startSec: 0, endSec: 20, speaker: 'manager', text },
    { startSec: 25, endSec: 50, speaker: 'client', text: 'Слушаю вас' },
];

/**
 * Записи одного разговора подряд: каждая начинается через `stepSec` после
 * начала предыдущей, длится `durationSec` секунд.
 */
export function chainRows(
    count: number,
    stepSec = 120,
    durationSec = 60,
): TranscriptionPipelineView[] {
    return Array.from({ length: count }, (_, index) =>
        makeRow(index + 1, {
            callStartedAt: at(index * stepSec),
            durationSec: String(durationSec),
        }),
    );
}

export interface FakeStoreOptions {
    /** Номера записей, которые хранилище видит в выборке кандидатов, но не отдаёт по номеру. */
    unreadable?: readonly number[];
    /** Названия сущностей CRM по номеру записи (колонка entity_name). */
    entityNames?: Readonly<Record<number, string>>;
}

/** Строка подходит под сущность запроса (null — любая сущность). */
const matchesEntity = (
    row: TranscriptionPipelineView,
    entity: TranscriptionConversationQuery['entity'],
): boolean =>
    entity === null ||
    (row.entityType === entity.type && row.entityId === entity.id);

/**
 * Подставное хранилище: выборка кандидатов повторяет условия настоящего
 * запроса (домен, готовая расшифровка, менеджер, сущность CRM, если задана,
 * отрезок времени). Названия сущностей — из `entityNames` по номеру записи.
 */
export function fakeStore(
    rows: readonly TranscriptionPipelineView[],
    options: FakeStoreOptions = {},
) {
    const findPipelineById = jest.fn((id: string) => {
        const row = rows.find(item => item.id === id);
        if (!row || options.unreadable?.includes(Number(id))) {
            return Promise.reject(new NotFoundException('not found'));
        }

        return Promise.resolve(row);
    });
    const findConversationCandidates = jest.fn(
        (domain: string, query: TranscriptionConversationQuery) =>
            Promise.resolve(
                rows
                    .filter(
                        row =>
                            row.domain === domain &&
                            row.status === 'done' &&
                            row.userId === query.userId &&
                            matchesEntity(row, query.entity) &&
                            row.callStartedAt !== null &&
                            row.callStartedAt >= query.from &&
                            row.callStartedAt <= query.to,
                    )
                    .sort(
                        (left, right) =>
                            Number(left.callStartedAt) -
                                Number(right.callStartedAt) ||
                            Number(left.id) - Number(right.id),
                    )
                    .map(row => ({
                        id: Number(row.id),
                        activityId: row.activityId,
                        callStartedAt: row.callStartedAt,
                        durationSec: parseTranscriptionDurationSec(
                            row.durationSec,
                        ),
                        entityType: row.entityType,
                        entityId: row.entityId,
                        entityName:
                            options.entityNames?.[Number(row.id)] ?? null,
                    })),
            ),
    );

    return {
        store: { findPipelineById, findConversationCandidates },
        findPipelineById,
        findConversationCandidates,
    };
}

export interface ServiceFixtureOptions {
    rows?: readonly TranscriptionPipelineView[];
    store?: FakeStoreOptions;
    /** Значения настроек склейки по ключам. */
    settings?: Record<string, string | null>;
    handler?: ModelHandler;
    redis?: FakeRedis;
    /** Читатель настроек падает. */
    readerFails?: boolean;
}

/** Режим «включён» (перезвон из другой карточки — по умолчанию выключен). */
export const MODE_ON = { CALL_CONVERSATION_MODE: 'on' } as const;

/** Склейка включена, перезвон из другой карточки — в режиме `mode`. */
export const otherEntityMode = (mode: 'off' | 'shadow' | 'on') => ({
    ...MODE_ON,
    CALL_CONVERSATION_OTHER_ENTITY_MODE: mode,
});

/** Служба и всё, что в неё подставлено. */
export function makeConversationService(options: ServiceFixtureOptions = {}) {
    const store = fakeStore(options.rows ?? [], options.store);
    const model = fakeGateway(options.handler);
    const reader = {
        get: jest.fn(),
        getMany: jest.fn((keys: readonly string[]) =>
            options.readerFails
                ? Promise.reject(new Error('база недоступна'))
                : Promise.resolve(
                      Object.fromEntries(
                          keys.map(key => [
                              key,
                              options.settings?.[key] ?? null,
                          ]),
                      ),
                  ),
        ),
    };
    const service = new ConversationSourceService(
        store.store as never,
        model.gateway as never,
        { get: jest.fn() } as never,
        reader,
        options.redis?.redis as never,
    );

    return { service, reader, ...store, ...model };
}

/** Ключи настроек, которые служба читает одним обращением. */
export const SETTING_KEYS = CALL_CONVERSATION_SETTING_KEYS;

/** Журнал сервиса: предупреждения и строки о найденном разговоре (вывод в консоль подавлен). */
export function spyOnServiceLog() {
    return {
        warn: jest.spyOn(Logger.prototype, 'warn').mockImplementation(),
        log: jest.spyOn(Logger.prototype, 'log').mockImplementation(),
    };
}
