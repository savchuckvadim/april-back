import type { AgentCallAnalysisDto } from '../../../agent-gate/dto/agent-analysis-request.dto';
import {
    callArgs,
    conversationRows,
    makeAnalysisService,
    makeResolution,
    spyOnAnalysisLog,
    type FakeAiRow,
} from './conversation-analysis.fixture';

/**
 * writeMain: запись, у которой есть действующая пометка ранней записи, сама
 * разбирается как главная (состав изменился) — пометка снимается (superseded),
 * а её прежний разбор, снятый пометкой, заменяется новым; затем в Битриксе
 * остаётся след у ранних записей.
 */

const rows = conversationRows(2);
const NAME = 'call-report-analyzer';
const DTO = {
    callType: 'presentation',
    summary: 'итог',
} as AgentCallAnalysisDto;

/** Пометка записи 2 как ранней: разбор у записи 3. */
const MARK: FakeAiRow = {
    id: '30',
    type: 'conversation-record',
    status: 'done',
    transcription_id: '2',
    user_result: { mainTranscriptionId: 3, order: 2 },
};

/** Её прежний разбор: снят пометкой (superseded), карточка осталась. */
const SUPERSEDED: FakeAiRow = {
    id: '70',
    type: 'agent-analysis',
    status: 'superseded',
    transcription_id: '2',
    report_item_id: '500',
    activity_id: '502',
    entity_type: 'deal',
    entity_id: 9001,
    user_id: 17,
    provider: NAME,
    user_result: { callType: 'cold', summary: 'одиночный' },
};

describe('ConversationAnalysisService.writeMain: пометка снимается, когда запись становится главной', () => {
    beforeEach(() => {
        spyOnAnalysisLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('действующая пометка получает статус superseded, сама запись остаётся', async () => {
        const resolution = makeResolution(rows);
        const { service, rows: stored } = makeAnalysisService({
            resolution,
            records: [MARK],
        });

        await service.writeMain('2', NAME, DTO, resolution);

        const marks = stored.filter(row => row.type === 'conversation-record');
        expect(marks.find(row => row.id === '30')?.status).toBe('superseded');
        // Пометка, которая могла бы появиться у записи 2, не создаётся: она главная.
        expect(marks.filter(row => row.transcription_id === '2')).toHaveLength(
            1,
        );
    });

    it('пометка была, а прежний разбор уже снят: новый пишется заменой по образцу догона, карточка и дело прежнего', async () => {
        const resolution = makeResolution(rows);
        const {
            service,
            rows: stored,
            intake,
            rewrite,
        } = makeAnalysisService({ resolution, records: [MARK, SUPERSEDED] });

        const written = await service.writeMain('2', NAME, DTO, resolution);

        // Приём бы счёл снятый разбор уже записанным и ничего не записал бы.
        expect(intake.intake).not.toHaveBeenCalled();
        const fresh = stored.find(
            row => row.type === 'agent-analysis' && row.id !== '70',
        );
        expect(fresh).toMatchObject({
            transcription_id: '2',
            report_item_id: '500',
            activity_id: '502',
            user_id: 17,
            user_result: {
                reanalysisOf: '70',
                conversation: {
                    records: [{ transcriptionId: 1 }, { transcriptionId: 2 }],
                },
            },
        });
        expect(written.aiId).toBe(fresh?.id);
        expect(rewrite.rewrite).toHaveBeenCalledTimes(1);
        expect(callArgs(rewrite.rewrite)[1]).toBe(resolution.source);
    });

    it('состав прежнего разбора тот же, но запись только что стала главной: всё равно новая запись', async () => {
        const resolution = makeResolution(rows);
        const sameComposition: FakeAiRow = {
            ...SUPERSEDED,
            user_result: {
                conversation: {
                    records: resolution.source.conversation?.records,
                },
            },
        };
        const {
            service,
            rows: stored,
            intake,
        } = makeAnalysisService({
            resolution,
            records: [MARK, sameComposition],
        });

        await service.writeMain('2', NAME, DTO, resolution);

        expect(intake.intake).not.toHaveBeenCalled();
        expect(
            stored.filter(row => row.type === 'agent-analysis'),
        ).toHaveLength(2);
    });

    it('пометки нет: поведение прежнее — снятый разбор без пометки держит идемпотентность приёма', async () => {
        const resolution = makeResolution(rows);
        const {
            service,
            rows: stored,
            intake,
            ai,
        } = makeAnalysisService({
            resolution,
            records: [SUPERSEDED],
        });

        await service.writeMain('2', NAME, DTO, resolution);

        expect(intake.intake).toHaveBeenCalledTimes(1);
        expect(
            stored.filter(row => row.type === 'agent-analysis'),
        ).toHaveLength(1);
        // Снимать нечего: статус superseded никому не ставится.
        expect(
            ai.update.mock.calls.filter(
                call => call[1]?.status === 'superseded',
            ),
        ).toHaveLength(0);
    });

    it('снять пометку не удалось: ошибка в журнале, разбор главной всё равно записывается', async () => {
        const resolution = makeResolution(rows);
        const { service, ai, intake } = makeAnalysisService({
            resolution,
            records: [MARK],
        });
        ai.update.mockRejectedValue(new Error('база недоступна'));
        const log = spyOnAnalysisLog();

        await expect(
            service.writeMain('2', NAME, DTO, resolution),
        ).resolves.toMatchObject({ aiId: '7' });

        expect(intake.intake).toHaveBeenCalledTimes(1);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('пометка ранней записи не снята'),
        );
    });
});

describe('ConversationAnalysisService.writeMain: след в Битриксе у ранних записей', () => {
    beforeEach(() => {
        spyOnAnalysisLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('после записи разбора и пометок вызывается след с составом разговора и карточкой главной', async () => {
        const resolution = makeResolution(rows);
        const {
            service,
            earlyCards,
            rows: stored,
        } = makeAnalysisService({
            resolution,
        });

        await service.writeMain('2', NAME, DTO, resolution);

        expect(earlyCards.noteEarlyRecords).toHaveBeenCalledTimes(1);
        expect(earlyCards.noteEarlyRecords).toHaveBeenCalledWith(
            resolution,
            500,
        );
        // К моменту следа пометка ранней записи уже есть: след ставит на ней признак.
        expect(stored.some(row => row.type === 'conversation-record')).toBe(
            true,
        );
    });

    it('карточки главной нет — след вызывается с null (дело не привязывается)', async () => {
        const resolution = makeResolution(rows);
        const { service, earlyCards, intake } = makeAnalysisService({
            resolution,
        });
        intake.intake.mockResolvedValue({
            aiId: '7',
            smartItemId: null,
            smartInstalled: false,
        });

        await service.writeMain('2', NAME, DTO, resolution);

        expect(earlyCards.noteEarlyRecords).toHaveBeenCalledWith(
            resolution,
            null,
        );
    });

    it('приём главной упал: следа в Битриксе нет', async () => {
        const resolution = makeResolution(rows);
        const { service, earlyCards, intake } = makeAnalysisService({
            resolution,
        });
        intake.intake.mockRejectedValue(new Error('смарт упал'));

        await expect(
            service.writeMain('2', NAME, DTO, resolution),
        ).rejects.toThrow('смарт упал');

        expect(earlyCards.noteEarlyRecords).not.toHaveBeenCalled();
    });

    it('пометка ранних не удалась: след всё равно вызывается (он сам не бросает)', async () => {
        const resolution = makeResolution(rows);
        const { service, earlyCards, ai } = makeAnalysisService({ resolution });
        ai.create.mockRejectedValue(new Error('база недоступна'));

        await service.writeMain('2', NAME, DTO, resolution);

        expect(earlyCards.noteEarlyRecords).toHaveBeenCalledTimes(1);
    });
});
