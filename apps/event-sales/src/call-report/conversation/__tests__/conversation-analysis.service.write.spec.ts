import type { AgentCallAnalysisDto } from '../../../agent-gate/dto/agent-analysis-request.dto';
import {
    callArgs,
    completion,
    conversationRows,
    makeAnalysisService,
    makeResolution,
    spyOnAnalysisLog,
    type FakeAiRow,
} from './conversation-analysis.fixture';

const rows = conversationRows(2);
const NAME = 'call-report-analyzer';
const DTO = {
    callType: 'presentation',
    summary: 'итог разговора',
    usage: {
        tokens: 1000,
        promptTokens: 900,
        completionTokens: 100,
        calls: 5,
        callsWithUsage: 5,
        model: 'm',
    },
} as AgentCallAnalysisDto;

/** Одиночный разбор главной записи (записан до появления соседней). */
const SINGLE: FakeAiRow = {
    id: '70',
    type: 'agent-analysis',
    status: 'done',
    transcription_id: '2',
    report_item_id: '500',
    activity_id: '502',
    entity_type: 'deal',
    entity_id: 9001,
    user_id: 17,
    provider: NAME,
    user_result: { callType: 'cold', summary: 'одиночный' },
};

const earlyAnalysis: FakeAiRow = {
    id: '10',
    type: 'agent-analysis',
    status: 'done',
    transcription_id: '1',
};

describe('ConversationAnalysisService.writeMain', () => {
    beforeEach(() => spyOnAnalysisLog());
    afterEach(() => jest.restoreAllMocks());

    describe('у главной записи ещё нет разбора: обычный приём по склеенному источнику', () => {
        it('приём получает разбор с составом разговора и расходом проверок, источник — склейку', async () => {
            const resolution = makeResolution(rows, {
                completions: [completion(100)],
            });
            const { service, intake } = makeAnalysisService({ resolution });

            const written = await service.writeMain('2', NAME, DTO, resolution);

            expect(written).toEqual({
                aiId: '7',
                smartItemId: 500,
                smartInstalled: true,
            });
            expect(intake.intake).toHaveBeenCalledTimes(1);
            const [id, agent, dto, domains, source] = callArgs(
                intake.intake,
            ) as [string, string, AgentCallAnalysisDto, null, unknown];
            expect(id).toBe('2');
            expect(agent).toBe(NAME);
            expect(domains).toBeNull();
            expect(source).toBe(resolution.source);
            expect(
                dto.conversation?.records.map(record => record.transcriptionId),
            ).toEqual([1, 2]);
            expect(dto.usage).toMatchObject({ tokens: 1100, calls: 6 });
            expect(DTO.conversation).toBeUndefined();
        });

        it('после записи ранние записи помечены, их одиночные разборы сняты', async () => {
            const resolution = makeResolution(rows);
            const { service, rows: stored } = makeAnalysisService({
                resolution,
                records: [earlyAnalysis],
            });

            await service.writeMain('2', NAME, DTO, resolution);

            const markers = stored.filter(
                row => row.type === 'conversation-record',
            );
            expect(markers).toHaveLength(1);
            expect(markers[0]).toMatchObject({
                transcription_id: '1',
                user_result: { mainTranscriptionId: 2, order: 1 },
            });
            expect(stored.find(row => row.id === '10')?.status).toBe(
                'superseded',
            );
        });

        it('разбор того же состава уже записан (повтор задания): замены нет, приём идемпотентен', async () => {
            const resolution = makeResolution(rows);
            const sameComposition: FakeAiRow = {
                ...SINGLE,
                user_result: {
                    conversation: {
                        records: resolution.source.conversation?.records,
                    },
                },
            };
            const { service, intake, ai, rewrite } = makeAnalysisService({
                resolution,
                records: [sameComposition],
            });

            await service.writeMain('2', NAME, DTO, resolution);

            expect(intake.intake).toHaveBeenCalledTimes(1);
            expect(rewrite.rewrite).not.toHaveBeenCalled();
            expect(ai.create).not.toHaveBeenCalledWith(
                expect.objectContaining({ type: 'agent-analysis' }),
            );
        });
    });

    describe('у главной записи уже есть одиночный разбор: замена по образцу догона', () => {
        const setup = () => {
            const resolution = makeResolution(rows, {
                completions: [completion(100)],
            });
            const env = makeAnalysisService({
                resolution,
                records: [
                    SINGLE,
                    {
                        id: '71',
                        type: 'call-classify',
                        result: 'presentation',
                        status: 'done',
                        transcription_id: '2',
                    },
                    earlyAnalysis,
                ],
            });

            return { resolution, ...env };
        };

        it('новая запись agent-analysis с reanalysisOf, карточкой и владельцем прежней; прежняя — superseded', async () => {
            const { service, resolution, rows: stored, intake } = setup();

            const written = await service.writeMain('2', NAME, DTO, resolution);

            const fresh = stored.filter(
                row =>
                    row.type === 'agent-analysis' &&
                    row.id !== '70' &&
                    row.id !== '10',
            );
            expect(fresh).toHaveLength(1);
            expect(fresh[0]).toMatchObject({
                transcription_id: '2',
                provider: NAME,
                report_item_id: '500',
                activity_id: '502',
                user_id: 17,
                // 1000 токенов разбора + 100 токенов проверки; цена портала 2 за 1000.
                tokens_count: 1100,
                price: 2.2,
            });
            expect(fresh[0].user_result).toMatchObject({
                reanalysisOf: '70',
                classifierCallType: 'presentation',
                conversation: {
                    records: [{ transcriptionId: 1 }, { transcriptionId: 2 }],
                },
            });
            expect(stored.find(row => row.id === '70')?.status).toBe(
                'superseded',
            );
            expect(intake.intake).not.toHaveBeenCalled();
            expect(written).toEqual({
                aiId: fresh[0].id,
                smartItemId: 500,
                smartInstalled: true,
            });
        });

        it('карточка переписывается готовым сервисом с источником всего разговора', async () => {
            const { service, resolution, rewrite } = setup();

            await service.writeMain('2', NAME, DTO, resolution);

            expect(rewrite.rewrite).toHaveBeenCalledTimes(1);
            const [record, source] = callArgs(rewrite.rewrite) as [
                { user_result: { conversation: { records: unknown[] } } },
                unknown,
            ];
            expect(record).toMatchObject({
                transcription_id: '2',
                provider: NAME,
            });
            expect(record.user_result.conversation.records).toHaveLength(2);
            expect(source).toBe(resolution.source);
        });

        it('после замены ранние записи помечены', async () => {
            const { service, resolution, rows: stored } = setup();

            await service.writeMain('2', NAME, DTO, resolution);

            expect(
                stored.find(
                    row =>
                        row.type === 'conversation-record' &&
                        row.transcription_id === '1',
                ),
            ).toMatchObject({
                user_result: { mainTranscriptionId: 2, order: 1 },
            });
            expect(stored.find(row => row.id === '10')?.status).toBe(
                'superseded',
            );
        });

        it('разговор вырос при той же главной (позднее поспела запись между): разбор другого состава тоже заменяется', async () => {
            const resolution = makeResolution(conversationRows(3));
            const previous: FakeAiRow = {
                ...SINGLE,
                id: '72',
                transcription_id: '3',
                user_result: {
                    conversation: {
                        records: makeResolution(
                            conversationRows(3).filter(r => r.id !== '2'),
                        ).source.conversation?.records,
                    },
                },
            };
            const {
                service,
                rows: stored,
                intake,
            } = makeAnalysisService({
                resolution,
                records: [previous],
            });

            await service.writeMain('3', NAME, DTO, resolution);

            expect(intake.intake).not.toHaveBeenCalled();
            expect(stored.find(row => row.id === '72')?.status).toBe(
                'superseded',
            );
        });

        it('карточка не переписалась (смарт не установлен): замена записана, ответ честный', async () => {
            const resolution = makeResolution(rows);
            const { service, rows: stored } = makeAnalysisService({
                resolution,
                records: [SINGLE],
                rewriteOutcome: { kind: 'smartMissing' },
            });

            const written = await service.writeMain('2', NAME, DTO, resolution);

            expect(written.smartInstalled).toBe(false);
            expect(written.smartItemId).toBe(500);
            expect(stored.find(row => row.id === '70')?.status).toBe(
                'superseded',
            );
        });

        it('переписывание карточки упало: замена не отменяется, поля ждут дописывания (in_report = false)', async () => {
            const resolution = makeResolution(rows);
            const {
                service,
                rows: stored,
                rewrite,
            } = makeAnalysisService({
                resolution,
                records: [SINGLE],
            });
            rewrite.rewrite.mockRejectedValue(new Error('Битрикс недоступен'));

            const written = await service.writeMain('2', NAME, DTO, resolution);

            const fresh = stored.find(
                row => row.type === 'agent-analysis' && row.id !== '70',
            );
            expect(fresh?.in_report).toBe(false);
            expect(written.aiId).toBe(fresh?.id);
            expect(written.smartItemId).toBe(500);
        });

        it('запись новой записи упала: прежний разбор остаётся, ранние записи не помечены, ошибка пробрасывается', async () => {
            const resolution = makeResolution(rows);
            const {
                service,
                rows: stored,
                ai,
            } = makeAnalysisService({
                resolution,
                records: [SINGLE, earlyAnalysis],
            });
            ai.create.mockRejectedValue(new Error('база недоступна'));

            await expect(
                service.writeMain('2', NAME, DTO, resolution),
            ).rejects.toThrow('база недоступна');

            expect(stored.find(row => row.id === '70')?.status).toBe('done');
            expect(stored.find(row => row.id === '10')?.status).toBe('done');
        });
    });

    describe('сбой внутри новой логики не роняет записанный разбор главной', () => {
        it('пометка ранней записи не удалась: разбор записан, ответ возвращён, ошибка в журнале', async () => {
            const resolution = makeResolution(rows);
            const { service, ai, intake } = makeAnalysisService({ resolution });
            ai.create.mockRejectedValue(new Error('база недоступна'));
            const log = spyOnAnalysisLog();

            await expect(
                service.writeMain('2', NAME, DTO, resolution),
            ).resolves.toEqual({
                aiId: '7',
                smartItemId: 500,
                smartInstalled: true,
            });

            expect(intake.intake).toHaveBeenCalledTimes(1);
            expect(log.error).toHaveBeenCalledWith(
                expect.stringContaining('ранние записи не помечены'),
            );
        });

        it('приём главной упал: ранние записи не помечаются', async () => {
            const resolution = makeResolution(rows);
            const { service, intake, ai } = makeAnalysisService({ resolution });
            intake.intake.mockRejectedValue(new Error('смарт упал'));

            await expect(
                service.writeMain('2', NAME, DTO, resolution),
            ).rejects.toThrow('смарт упал');

            expect(ai.create).not.toHaveBeenCalled();
        });
    });
});
