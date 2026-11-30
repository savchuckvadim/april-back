import { Logger } from '@nestjs/common';
import {
    conversationHarness,
    EARLY_ID,
    earlyCall,
    earlyRow,
    mainAnalysis,
    mainCallOf,
    MAIN_ID,
    PLACEMENTS,
    rowOf,
} from './call-page-conversation.fixture';

describe('CallPageConversationService: состав разговора', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    describe('главная запись со составом разговора', () => {
        it('строки читаются только у остальных записей, сегменты на общей оси', async () => {
            const { service, findPipelineById } = conversationHarness();
            const call = mainCallOf();

            const { source } = await service.resolve(call);

            expect(findPipelineById).toHaveBeenCalledTimes(1);
            expect(findPipelineById).toHaveBeenCalledWith(EARLY_ID);
            expect(source.durationSec).toBe('160');
            expect(source.startedAt).toEqual(
                new Date('2026-11-12T09:41:00.000Z'),
            );
            expect(source.segments?.map(item => item.startSec)).toEqual([
                0, 7, 90, 100, 109,
            ]);
            expect(source.text).toContain('[00:00]');
            expect(source.text).toContain('связь прервалась');
            expect(source.conversation?.openedRecord).toBeNull();
        });

        it('места записей и звук по каждой записи', async () => {
            const { service } = conversationHarness({
                rows: {
                    [EARLY_ID]: earlyRow({ activityId: null }),
                    [MAIN_ID]: rowOf(),
                },
            });

            const { source } = await service.resolve(mainCallOf());
            const records = source.conversation?.records ?? [];

            expect(records.map(record => record.placement)).toEqual([
                expect.objectContaining({
                    order: 1,
                    offsetSec: 0,
                    durationSec: 100,
                    gapSec: null,
                }),
                expect.objectContaining({
                    order: 2,
                    offsetSec: 100,
                    durationSec: 60,
                    gapSec: 80,
                }),
            ]);
            expect(records.map(record => record.hasAudio)).toEqual([
                false,
                true,
            ]);
            expect(records.map(record => record.startedAt)).toEqual([
                new Date('2026-11-12T09:41:00.000Z'),
                new Date('2026-11-12T09:44:00.000Z'),
            ]);
            expect(source.hasAudio).toBe(true);
        });

        it('у какой-то записи нет сегментов — текст без времени', async () => {
            const { service } = conversationHarness({
                rows: {
                    [EARLY_ID]: earlyRow({ segments: null }),
                    [MAIN_ID]: rowOf(),
                },
            });

            const { source } = await service.resolve(mainCallOf());

            expect(source.segments).toBeNull();
            expect(source.durationSec).toBe('160');
            expect(
                source.conversation?.records.map(record => record.segments),
            ).toEqual([null, null]);
        });
    });

    describe('запись разговора не годится — одна главная, без падения', () => {
        const plain = {
            startedAt: rowOf().callStartedAt,
            durationSec: '60',
            hasAudio: true,
        };

        it.each([
            ['пропала', {}],
            [
                'другого портала',
                { [EARLY_ID]: earlyRow({ domain: 'other.bitrix24.ru' }) },
            ],
            [
                'ещё не готова',
                { [EARLY_ID]: earlyRow({ status: 'processing' }) },
            ],
            ['с ошибкой', { [EARLY_ID]: earlyRow({ status: 'error' }) }],
        ])('запись %s', async (_title, rows) => {
            const { service } = conversationHarness({
                rows: { [MAIN_ID]: rowOf(), ...rows },
            });
            const call = mainCallOf();

            const shown = await service.resolve(call);

            expect(shown.call).toBe(call);
            expect(shown.source).toEqual(
                expect.objectContaining({
                    ...plain,
                    segments: call.row.segments,
                    text: call.row.text,
                }),
            );
            expect('conversation' in shown.source).toBe(false);
            expect(warn).toHaveBeenCalledTimes(1);
        });

        it('главной нет в составе разговора — одна главная, предупреждение', async () => {
            const { service } = conversationHarness();
            const call = mainCallOf([
                mainAnalysis({}, [
                    PLACEMENTS[0],
                    { ...PLACEMENTS[1], transcriptionId: 77 },
                ]),
            ]);

            const shown = await service.resolve(call);

            expect('conversation' in shown.source).toBe(false);
            expect(warn).toHaveBeenCalledTimes(1);
        });

        it('ссылка на раннюю запись при негодной записи — одна главная', async () => {
            const { service } = conversationHarness({
                rows: { [MAIN_ID]: rowOf() },
            });

            const shown = await service.resolve(earlyCall());

            expect(shown.call.row.id).toBe(MAIN_ID);
            expect('conversation' in shown.source).toBe(false);
        });
    });

    describe('состав разговора для звука', () => {
        it('главная — состав из её разбора, строки не читаются', async () => {
            const { service, findPipelineById } = conversationHarness();

            expect(await service.placements(mainCallOf())).toEqual(PLACEMENTS);
            expect(findPipelineById).not.toHaveBeenCalled();
        });

        it('ранняя запись — состав главной', async () => {
            const { service } = conversationHarness();

            expect(await service.placements(earlyCall())).toEqual(PLACEMENTS);
        });

        it('главная ранней негодна — состава нет', async () => {
            const { service } = conversationHarness({ rows: {} });

            expect(await service.placements(earlyCall())).toBeNull();
        });
    });
});
