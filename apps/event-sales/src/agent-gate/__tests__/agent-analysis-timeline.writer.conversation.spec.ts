import { Logger } from '@nestjs/common';
import { AgentAnalysisTimelineWriter } from '../services/agent-analysis-timeline.writer';

/**
 * Записи в Битрикс для ранней записи разговора из нескольких записей: одна
 * запись в таймлайн карточки (без правки её полей) и привязка дела звонка к
 * карточке главной записи. Настоящего Битрикса нет: подставки.
 */

const SMART_INFO = { entityTypeId: 1056 } as never;
const PAGE_URL = 'https://site.test/call/3-sig';

const ROW = {
    id: '1',
    domain: 'test.bitrix24.ru',
    activityId: '501',
    userId: '17',
} as never;

function makeWriter(options: { bindError?: Error; comment?: Error } = {}) {
    const bitrix = {
        timeline: {
            addTimelineComment: jest.fn(() =>
                options.comment
                    ? Promise.reject(options.comment)
                    : Promise.resolve(1),
            ),
        },
        activity: {
            addBinding: jest.fn(() =>
                options.bindError
                    ? Promise.reject(options.bindError)
                    : Promise.resolve(true),
            ),
        },
    };
    const logger = new Logger('test');
    const warn = jest.spyOn(logger, 'warn').mockImplementation();
    const writer = new AgentAnalysisTimelineWriter(bitrix as never, logger);

    return { writer, bitrix, warn };
}

describe('AgentAnalysisTimelineWriter.writeConversationRecordNote', () => {
    afterEach(() => jest.restoreAllMocks());

    it('одна запись в таймлайн карточки смарта от владельца звонка: число записей и ссылка', async () => {
        const { writer, bitrix } = makeWriter();

        await writer.writeConversationRecordNote(
            SMART_INFO,
            ROW,
            601,
            3,
            PAGE_URL,
        );

        expect(bitrix.timeline.addTimelineComment).toHaveBeenCalledTimes(1);
        expect(bitrix.timeline.addTimelineComment).toHaveBeenCalledWith({
            ENTITY_ID: 601,
            ENTITY_TYPE: 'DYNAMIC_1056',
            COMMENT: expect.stringContaining('из 3 записей') as string,
            AUTHOR_ID: '17',
        });
        expect(bitrix.activity.addBinding).not.toHaveBeenCalled();
    });

    it('владелец звонка неизвестен — автор администратор (#1) с предупреждением, как у остальных записей', async () => {
        const { writer, bitrix, warn } = makeWriter();

        await writer.writeConversationRecordNote(
            SMART_INFO,
            { ...(ROW as object), userId: null } as never,
            601,
            2,
            null,
        );

        expect(bitrix.timeline.addTimelineComment).toHaveBeenCalledWith(
            expect.objectContaining({ AUTHOR_ID: '1' }),
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('Автор записи таймлайна не определён'),
        );
    });

    it('сбой Битрикса пробрасывается вызывающему', async () => {
        const { writer } = makeWriter({ comment: new Error('Битрикс упал') });

        await expect(
            writer.writeConversationRecordNote(SMART_INFO, ROW, 601, 2, null),
        ).rejects.toThrow('Битрикс упал');
    });
});

describe('AgentAnalysisTimelineWriter.bindActivityToItem', () => {
    afterEach(() => jest.restoreAllMocks());

    it('дело звонка привязывается к карточке: номер дела, тип смарта, номер карточки', async () => {
        const { writer, bitrix } = makeWriter();

        const bound = await writer.bindActivityToItem(SMART_INFO, ROW, 777);

        expect(bound).toBe(true);
        expect(bitrix.activity.addBinding).toHaveBeenCalledWith(501, 1056, 777);
    });

    it('«уже привязано» — успех', async () => {
        const { writer, warn } = makeWriter({
            bindError: new Error('ALREADY_BOUND'),
        });

        expect(await writer.bindActivityToItem(SMART_INFO, ROW, 777)).toBe(
            true,
        );
        expect(warn).not.toHaveBeenCalled();
    });

    it('другая ошибка — false с предупреждением, исключения нет', async () => {
        const { writer, warn } = makeWriter({
            bindError: new Error('дело не найдено'),
        });

        expect(await writer.bindActivityToItem(SMART_INFO, ROW, 777)).toBe(
            false,
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('дело не найдено'),
        );
    });

    it('у записи нет номера дела — false без обращения к Битриксу', async () => {
        const { writer, bitrix } = makeWriter();

        const bound = await writer.bindActivityToItem(
            SMART_INFO,
            { ...(ROW as object), activityId: null } as never,
            777,
        );

        expect(bound).toBe(false);
        expect(bitrix.activity.addBinding).not.toHaveBeenCalled();
    });
});
