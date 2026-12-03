import { reanalysisListRunKey } from '@lib/sales-ai-analytics';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import {
    containing,
    DOMAIN,
    makeUseCase,
    NOW,
    oldRecord,
} from './call-report-reanalyze.fixture';

/**
 * Переразбор по списку транскрипций: та же джоба, тот же пул и та же запись
 * результата, что у периода, но кандидаты — ровно заданные транскрипции
 * (и разборы текущей версии), статус — по ключу списка, метка прогона в
 * новых записях, отчёт согласия версий не строится, повтор запуска
 * переразобранные звонки пропускает. Битрикса среди зависимостей нет.
 */
const IDS = ['4461', '4462', '4463'];
const RUN_KEY = reanalysisListRunKey(IDS);
const LIST = { domain: DOMAIN, transcriptionIds: IDS };

/** Три готовые строки портала и активные разборы текущей версии. */
const threeCurrent = () => ({
    byId: { '4461': {}, '4462': {}, '4463': {} },
    records: [
        oldRecord('1', '4461', CALL_REPORT_PROMPT_VERSION),
        oldRecord('2', '4462', CALL_REPORT_PROMPT_VERSION),
        oldRecord('3', '4463', CALL_REPORT_PROMPT_VERSION),
    ],
});

describe('CallReportReanalyzeUseCase: прогон по списку', () => {
    it('переразбирает все транскрипции списка — и разборы текущей версии; запись — как у периода, с меткой прогона', async () => {
        const { useCase, db, ofType, rerunService, transcriptionStore } =
            makeUseCase(threeCurrent());

        const result = await useCase.execute(LIST, NOW);

        expect(rerunService.rerun).toHaveBeenCalledTimes(3);
        expect(rerunService.rerun).toHaveBeenCalledWith({
            transcriptionId: '4461',
            source: containing({ weightedScore: 70 }),
            model: 'gpt-x',
            speakerLabelsSettings: containing({ deepAnalysisModel: 'gpt-x' }),
        });
        // Период не читается: строки — по номерам списка.
        expect(transcriptionStore.findDoneInPeriodLite).not.toHaveBeenCalled();
        const fresh = ofType('agent-analysis').filter(
            record => record.provider === 'call-report-reanalyzer',
        );
        expect(fresh).toHaveLength(3);
        expect(fresh[0]).toMatchObject({
            transcription_id: '4461',
            report_item_id: '500',
            activity_id: 'a-old',
            user_id: 317,
            user_result: containing({
                reanalysisOf: '1',
                reanalysisRun: RUN_KEY,
                versions: containing({ prompt: CALL_REPORT_PROMPT_VERSION }),
            }),
        });
        for (const id of ['1', '2', '3']) {
            expect(db.find(record => record.id === id)?.status).toBe(
                'superseded',
            );
        }
        expect(result).toMatchObject({
            from: '',
            to: '',
            candidates: 3,
            done: 3,
            skipped: 0,
            continuedWith: null,
            reportIds: [],
        });
        // Отчёт согласия версий по списку не строится.
        expect(ofType('ai-analytics-version-agreement')).toEqual([]);
        const status = ofType('call-report-reanalysis-run');
        expect(status).toHaveLength(1);
        expect(status[0]).toMatchObject({
            activity_id: RUN_KEY,
            user_result: containing({
                runKey: RUN_KEY,
                transcriptionIds: IDS,
                from: '',
                to: '',
                userIds: null,
                finished: true,
                done: 3,
            }),
        });
    });

    it('чужой портал, нет строки или расшифровки, нет активного разбора — пропуск с причиной в статусе', async () => {
        const fixture = makeUseCase({
            byId: {
                '4461': {},
                '4462': { domain: 'other.bitrix24.ru' },
                '4463': { status: 'error' },
                '4465': {},
                '4466': {},
            },
            records: [
                oldRecord('1', '4461', CALL_REPORT_PROMPT_VERSION),
                oldRecord('2', '4462', CALL_REPORT_PROMPT_VERSION),
                { ...oldRecord('6', '4466', null), status: 'superseded' },
            ],
        });
        const ids = ['4461', '4462', '4463', '4464', '4465', '4466', 'abc'];
        await fixture.useCase.execute(
            { domain: DOMAIN, transcriptionIds: ids },
            NOW,
        );
        expect(fixture.rerunService.rerun).toHaveBeenCalledTimes(1);
        expect(fixture.rerunCall(0).transcriptionId).toBe('4461');
        // Номер не из цифр в хранилище не ходит.
        expect(
            fixture.transcriptionStore.findPipelineById,
        ).not.toHaveBeenCalledWith('abc');
        expect(
            fixture.ofType('call-report-reanalysis-run')[0].user_result,
        ).toMatchObject({
            candidates: 1,
            skipped: 6,
            skippedBy: {
                foreignDomain: 1,
                noTranscription: 3,
                noAnalysis: 1,
                noActive: 1,
                doneInRun: 0,
            },
        });
    });

    it('сбой хранилища расшифровок (не «не найдено») роняет часть, а не превращается в пропуск', async () => {
        const { useCase, transcriptionStore, rerunService } =
            makeUseCase(threeCurrent());
        transcriptionStore.findPipelineById.mockRejectedValueOnce(
            new Error('база недоступна'),
        );
        await expect(useCase.execute(LIST, NOW)).rejects.toThrow(
            'база недоступна',
        );
        expect(rerunService.rerun).not.toHaveBeenCalled();
    });

    it('повтор запуска с тем же списком (в другом порядке) переразобранные не трогает, счётчики прогона сохраняются', async () => {
        const fixture = makeUseCase(threeCurrent());
        await fixture.useCase.execute(LIST, NOW);
        fixture.rerunService.rerun.mockClear();

        const again = await fixture.useCase.execute(
            { domain: DOMAIN, transcriptionIds: ['4463', '4461', '4462'] },
            NOW,
        );

        expect(fixture.rerunService.rerun).not.toHaveBeenCalled();
        const status = fixture.ofType('call-report-reanalysis-run');
        expect(status).toHaveLength(1);
        expect(status[0].user_result).toMatchObject({
            part: 2,
            candidates: 0,
            done: 3,
            total: 3,
            tokens: 3600,
            skippedBy: containing({ doneInRun: 3 }),
            finished: true,
        });
        expect(again).toMatchObject({ processed: 0, done: 3 });
    });

    it('квота исчерпана — продолжение той же нагрузкой с part + 1, jobId по ключу списка', async () => {
        const { useCase, queueDispatcher } = makeUseCase(threeCurrent());
        await useCase.execute({ ...LIST, quota: 1 }, NOW);
        expect(queueDispatcher.dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-reanalyze',
            { ...LIST, quota: 1, part: 2 },
            `call-report-reanalyze:${DOMAIN}:${RUN_KEY}:run:part-2`,
            containing({ attempts: 1 }),
        );
    });

    it('dryRun: модель не зовётся, в статусе списка кандидаты и оценка стоимости', async () => {
        const { useCase, rerunService, ofType } = makeUseCase({
            ...threeCurrent(),
            recent: [{ tokens_count: 2000, price: 3 }],
        });
        await useCase.execute({ ...LIST, dryRun: true }, NOW);
        expect(rerunService.rerun).not.toHaveBeenCalled();
        const [status] = ofType('call-report-reanalysis-run');
        expect(status.activity_id).toBe(`${RUN_KEY}:dry`);
        expect(status.user_result).toMatchObject({
            dryRun: true,
            finished: true,
            candidates: 3,
            runKey: `${RUN_KEY}:dry`,
            estimate: { estimatedTokens: 6000, estimatedPrice: 9 },
        });
    });
});
