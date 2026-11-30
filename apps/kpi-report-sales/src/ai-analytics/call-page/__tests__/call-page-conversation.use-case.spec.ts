import { Logger } from '@nestjs/common';
import { aiRecord, MAIN_ID, rowOf } from './call-page-conversation.fixture';
import {
    ANALYSIS_EXTRA,
    build,
    earlyLink,
    mainLink,
} from './call-page-conversation.page.fixture';

describe('CallPageUseCase: разговор из нескольких записей', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    it('обычный звонок: ответ прежний — новых полей нет, лишних чтений нет', async () => {
        const { useCase, findPipelineById, findByTranscriptionIds } = build({
            link: {
                transcriptionId: MAIN_ID,
                records: [
                    aiRecord({
                        id: '10',
                        type: 'agent-analysis',
                        status: 'done',
                        report_item_id: '512',
                        user_result: {
                            summary: 'Один звонок.',
                            objections: ANALYSIS_EXTRA.objections,
                        },
                    }),
                ],
            },
        });

        const page = await useCase.load('token');
        const json = JSON.stringify(page);

        expect(Object.keys(page.call)).toEqual([
            'managerName',
            'startedAt',
            'durationSec',
            'callTypeTitle',
            'callTypeReason',
            'hasAudio',
            'smartUrl',
            'crmUrl',
        ]);
        expect(page.call.durationSec).toBe(60);
        expect(json).not.toContain('conversation');
        expect(json).not.toContain('recordStartSec');
        expect(json).not.toContain('"record"');
        expect(page.transcript).toHaveLength(2);
        expect(findPipelineById).toHaveBeenCalledTimes(1);
        expect(findByTranscriptionIds).not.toHaveBeenCalled();
    });

    it('главная: сегменты всех записей на общей оси с номером записи и секундой внутри', async () => {
        const { useCase } = build(mainLink());

        const page = await useCase.load('token');

        expect(
            page.transcript.map(segment => [
                segment.index,
                segment.startSec,
                segment.record,
                segment.recordStartSec,
            ]),
        ).toEqual([
            [0, 0, 1, 0],
            [1, 7, 1, 7],
            [2, 90, 1, 90],
            [3, 100, 2, 0],
            [4, 109, 2, 9],
        ]);
        expect(page.transcriptTimed).toBe(true);
    });

    it('главная: полная длительность, начало первой записи, состав разговора', async () => {
        const { useCase } = build(mainLink());

        const { call } = await useCase.load('token');

        expect(call.durationSec).toBe(160);
        expect(call.startedAt).toBe('2026-11-12T09:41:00.000Z');
        expect(call.hasAudio).toBe(true);
        expect(call.conversation).toEqual({
            openedRecord: null,
            records: [
                {
                    order: 1,
                    startedAt: '2026-11-12T09:41:00.000Z',
                    durationSec: 100,
                    offsetSec: 0,
                    gapSec: null,
                    hasAudio: true,
                },
                {
                    order: 2,
                    startedAt: '2026-11-12T09:44:00.000Z',
                    durationSec: 60,
                    offsetSec: 100,
                    gapSec: 80,
                    hasAudio: true,
                },
            ],
        });
    });

    it('цитата из первой записи находит свой сегмент и запись; из второй — свой', async () => {
        const { useCase } = build(mainLink());

        const page = await useCase.load('token');
        const objection = page.highlights.find(h => h.kind === 'objection');
        const price = page.highlights.find(h => h.kind === 'price');
        const step = page.highlights.find(h => h.kind === 'moment');

        expect(objection).toMatchObject({
            segmentIndexes: [1],
            startSec: 7,
            record: 1,
            recordStartSec: 7,
        });
        expect(price).toMatchObject({
            segmentIndexes: [3],
            startSec: 100,
            record: 2,
            recordStartSec: 0,
        });
        // 110-я секунда общей оси больше длительности одной главной записи (60).
        expect(step).toMatchObject({
            segmentIndexes: [4],
            startSec: 109,
            record: 2,
            recordStartSec: 9,
        });
    });

    it('ссылка на раннюю запись: страница главной, открытая запись запомнена', async () => {
        const { useCase, managers } = build(earlyLink());

        const page = await useCase.load('token');

        expect(page.summary).toBe('Разговор из двух записей.');
        expect(page.call.conversation?.openedRecord).toBe(1);
        expect(page.call.conversation?.records).toHaveLength(2);
        expect(page.call.durationSec).toBe(160);
        expect(page.call.smartUrl).toBe(
            'https://portal.bitrix24.ru/crm/type/1040/details/512/',
        );
        expect(managers.nameOf).toHaveBeenCalledWith(
            'portal.bitrix24.ru',
            rowOf().userId,
        );
        expect(page.transcript.map(segment => segment.record)).toEqual([
            1, 1, 1, 2, 2,
        ]);
    });
});
