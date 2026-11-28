import { Logger } from '@nestjs/common';
import {
    aiRecord,
    conversationHarness,
    DOMAIN,
    EARLY_ID,
    earlyCall,
    earlyRow,
    mainAnalysis,
    mainCallOf,
    MAIN_ID,
    markerOf,
    PLACEMENTS,
    rowOf,
    supersededAnalysis,
} from './call-page-conversation.fixture';

describe('CallPageConversationService', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    describe('обычный звонок', () => {
        it('страница как раньше, ни одного чтения из базы', async () => {
            const { service, findPipelineById, findByTranscriptionIds } =
                conversationHarness();
            const call = mainCallOf([
                aiRecord({
                    id: '10',
                    type: 'agent-analysis',
                    status: 'done',
                    user_result: { summary: 'Один звонок.' },
                }),
            ]);

            const shown = await service.resolve(call);

            expect(shown.call).toBe(call);
            expect(shown.source).toEqual({
                startedAt: call.row.callStartedAt,
                durationSec: '60',
                segments: call.row.segments,
                text: call.row.text,
                hasAudio: true,
            });
            expect('conversation' in shown.source).toBe(false);
            expect(findPipelineById).not.toHaveBeenCalled();
            expect(findByTranscriptionIds).not.toHaveBeenCalled();
        });

        it('состав из одной записи разговором не считается', async () => {
            const { service, findPipelineById } = conversationHarness();
            const call = mainCallOf([mainAnalysis({}, PLACEMENTS.slice(1))]);

            const shown = await service.resolve(call);

            expect('conversation' in shown.source).toBe(false);
            expect(findPipelineById).not.toHaveBeenCalled();
        });

        it('места записей и главная: обычный звонок — тот же звонок', async () => {
            const { service } = conversationHarness();
            const call = mainCallOf([
                aiRecord({ id: '10', type: 'agent-analysis', status: 'done' }),
            ]);

            expect(await service.placements(call)).toBeNull();
            expect(await service.mainCall(call)).toBe(call);
        });
    });

    describe('ссылка на раннюю запись', () => {
        it('показывается главная, запомнен номер открытой записи', async () => {
            const { service, findByTranscriptionIds } = conversationHarness();

            const route = await service.route(earlyCall());

            expect(route.openedRecord).toBe(1);
            expect(route.call.row.id).toBe(MAIN_ID);
            expect(route.call.records).toEqual([mainAnalysis()]);
            expect(findByTranscriptionIds).toHaveBeenCalledWith([MAIN_ID]);
        });

        it('страница ранней записи — склеенный разговор главной', async () => {
            const { service } = conversationHarness();

            const shown = await service.resolve(earlyCall());

            expect(shown.call.row.id).toBe(MAIN_ID);
            expect(shown.source.conversation?.openedRecord).toBe(1);
            expect(shown.source.conversation?.records).toHaveLength(2);
        });

        it('главная не найдена — всё как сейчас: звонок ранней записи', async () => {
            const { service } = conversationHarness({
                rows: { [EARLY_ID]: earlyRow() },
            });
            const call = earlyCall();

            const route = await service.route(call);
            const shown = await service.resolve(call);

            expect(route).toEqual({ call, openedRecord: null });
            expect(shown.call).toBe(call);
            expect('conversation' in shown.source).toBe(false);
            expect(warn).toHaveBeenCalled();
        });

        it('главная другого портала — как сейчас', async () => {
            const { service, findByTranscriptionIds } = conversationHarness({
                rows: { [MAIN_ID]: rowOf({ domain: 'other.bitrix24.ru' }) },
            });
            const call = earlyCall();

            const route = await service.route(call);

            expect(route).toEqual({ call, openedRecord: null });
            expect(findByTranscriptionIds).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalled();
        });

        it('у главной нет действующего разбора — как сейчас', async () => {
            const { service } = conversationHarness({
                ais: {
                    [MAIN_ID]: [
                        aiRecord({
                            id: '901',
                            type: 'agent-analysis',
                            status: 'superseded',
                        }),
                    ],
                },
            });
            const call = earlyCall();

            expect(await service.route(call)).toEqual({
                call,
                openedRecord: null,
            });
            expect(warn).toHaveBeenCalled();
        });

        it('сбой чтения записей главной не роняет страницу', async () => {
            const { service, findByTranscriptionIds } = conversationHarness();
            findByTranscriptionIds.mockRejectedValueOnce(new Error('база'));
            const call = earlyCall();

            expect(await service.route(call)).toEqual({
                call,
                openedRecord: null,
            });
        });

        it('пометка на саму себя не уводит никуда и ничего не читает', async () => {
            const { service, findPipelineById } = conversationHarness();
            const call = earlyCall([markerOf(1, Number(EARLY_ID))]);

            expect(await service.route(call)).toEqual({
                call,
                openedRecord: null,
            });
            expect(findPipelineById).not.toHaveBeenCalled();
        });

        it('снятая пометка (замещена) — запись как обычная', async () => {
            const { service, findPipelineById } = conversationHarness();
            const call = earlyCall([
                aiRecord({ ...markerOf(), status: 'superseded' }),
                supersededAnalysis(),
            ]);

            expect(await service.route(call)).toEqual({
                call,
                openedRecord: null,
            });
            expect(findPipelineById).not.toHaveBeenCalled();
        });
    });

    it('ссылка на раннюю запись открывает главную и для страницы руководителя', async () => {
        const { service } = conversationHarness();

        const main = await service.mainCall(earlyCall());

        expect(main.row.id).toBe(MAIN_ID);
        expect(main.domain).toBe(DOMAIN);
    });
});
