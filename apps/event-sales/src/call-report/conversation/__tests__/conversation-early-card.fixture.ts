import { Logger } from '@nestjs/common';
import { ConversationEarlyCardService } from '../conversation-early-card.service';
import {
    conversationRows,
    fakeAis,
    makeResolution,
    type FakeAiRow,
} from './conversation-analysis.fixture';

/**
 * Подставки для следа в Битриксе у ранних записей разговора: хранилище `ais`
 * в памяти, подставной Битрикс (таймлайн и привязка дел), поиск смарта и
 * адрес страницы разбора. Настоящих запросов нет.
 */

/** Описание смарта «AI-анализ звонков» на портале. */
export const SMART_INFO = {
    entityTypeId: 1056,
    typeId: 128,
    ufKeyByCode: {},
    enumItems: {},
};

/** Адрес страницы разбора главной записи. */
export const PAGE_URL = 'https://site.test/call/3-sig';

/** Прежний разбор ранней записи: снят пометкой, карточка осталась. */
export const earlyAnalysis = (
    transcriptionId: string,
    itemId: string,
): FakeAiRow => ({
    id: `1${transcriptionId}0`,
    type: 'agent-analysis',
    status: 'superseded',
    transcription_id: transcriptionId,
    report_item_id: itemId,
});

/** Пометка ранней записи: разбор у записи 3. */
export const earlyMarker = (
    transcriptionId: string,
    over: Record<string, unknown> = {},
): FakeAiRow => ({
    id: `2${transcriptionId}0`,
    type: 'conversation-record',
    status: 'done',
    transcription_id: transcriptionId,
    user_result: { mainTranscriptionId: 3, order: Number(transcriptionId) },
    ...over,
});

export interface EarlyCardOptions {
    records?: FakeAiRow[];
    /** Смарт не установлен. */
    noSmart?: boolean;
    /** Адрес страницы: строка, null или сбой. */
    pageUrl?: string | null | Error;
    /** Привязка дела отвечает ошибкой. */
    bindError?: Error;
    /** Запись в таймлайн отвечает ошибкой. */
    commentError?: Error;
    /** Подготовка Битрикса падает. */
    initError?: Error;
}

/** Сервис следа в Битриксе и всё, что в него подставлено; разговор из трёх записей. */
export function makeEarlyCardService(options: EarlyCardOptions = {}) {
    const store = fakeAis(options.records);
    const timeline = {
        addTimelineComment: jest.fn((comment: Record<string, unknown>) =>
            options.commentError
                ? Promise.reject(options.commentError)
                : Promise.resolve(comment.ENTITY_ID),
        ),
    };
    const activity = {
        addBinding: jest.fn(
            (activityId: number, entityTypeId: number, itemId: number) =>
                options.bindError
                    ? Promise.reject(options.bindError)
                    : Promise.resolve({ activityId, entityTypeId, itemId }),
        ),
    };
    const pbxService = {
        init: jest.fn(() =>
            options.initError
                ? Promise.reject(options.initError)
                : Promise.resolve({ bitrix: { timeline, activity } }),
        ),
    };
    const smartResolver = {
        resolve: jest
            .fn()
            .mockResolvedValue(options.noSmart ? null : SMART_INFO),
    };
    const pageUrl = options.pageUrl === undefined ? PAGE_URL : options.pageUrl;
    const callPageLinks = {
        urlFor: jest.fn(() =>
            pageUrl instanceof Error
                ? Promise.reject(pageUrl)
                : Promise.resolve(pageUrl),
        ),
    };
    const service = new ConversationEarlyCardService(
        store.ai as never,
        pbxService as never,
        smartResolver as never,
        callPageLinks as never,
    );
    const resolution = makeResolution(conversationRows(3));

    return {
        service,
        resolution,
        timeline,
        activity,
        pbxService,
        smartResolver,
        callPageLinks,
        ...store,
    };
}

/** Журнал сервиса: вывод в консоль подавлен, записи видны тесту. */
export function spyOnEarlyCardLog() {
    return {
        warn: jest.spyOn(Logger.prototype, 'warn').mockImplementation(),
        error: jest.spyOn(Logger.prototype, 'error').mockImplementation(),
        log: jest.spyOn(Logger.prototype, 'log').mockImplementation(),
    };
}
