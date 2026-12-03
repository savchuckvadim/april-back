import { reanalysisListRunKey } from '@lib/sales-ai-analytics';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import {
    DOMAIN,
    makeUseCase,
    NOW,
    oldRecord,
    type FixtureOptions,
} from './call-report-reanalyze.fixture';

/**
 * Прогон по списку, повторы и границы: неполный итог — сбой без новой
 * записи (ночной догон её не подберёт и карточку в Битриксе не тронет),
 * повтор переразбирает звонок, если сменились правила разбора портала;
 * dryRun пишет свой статус и боевой не затирает.
 */
const IDS = ['4461', '4462'];
const RUN_KEY = reanalysisListRunKey(IDS);
const LIST = { domain: DOMAIN, transcriptionIds: IDS };

const twoCurrent = (over: FixtureOptions = {}): FixtureOptions => ({
    byId: { '4461': {}, '4462': {} },
    records: [
        oldRecord('1', '4461', CALL_REPORT_PROMPT_VERSION),
        oldRecord('2', '4462', CALL_REPORT_PROMPT_VERSION),
    ],
    ...over,
});

describe('CallReportReanalyzeUseCase: повтор прогона по списку', () => {
    it('неполный итог — сбой с причиной: новой записи нет, старая активна, повтор списка переразберёт звонок', async () => {
        const fixture = makeUseCase(twoCurrent({ rerun: 'incomplete' }));

        const result = await fixture.useCase.execute(LIST, NOW);

        expect(fixture.aiService.create).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'agent-analysis' }),
        );
        expect(fixture.aiService.update).not.toHaveBeenCalledWith('1', {
            status: 'superseded',
        });
        expect(
            fixture.db.filter(record => record.status === 'superseded'),
        ).toEqual([]);
        expect(result).toMatchObject({ done: 0, failed: 2 });
        const [status] = fixture.ofType('call-report-reanalysis-run');
        expect(status.user_result).toMatchObject({
            done: 0,
            failed: 2,
            lastError: expect.stringContaining('разбор неполный') as unknown,
        });

        // Повтор того же списка: звонки не помечены — снова кандидаты.
        fixture.rerunService.rerun.mockClear();
        await fixture.useCase.execute(LIST, NOW);
        expect(fixture.rerunService.rerun).toHaveBeenCalledTimes(2);
    });

    it('правила разбора портала включили после прогона — тот же список переразбирается снова', async () => {
        const fixture = makeUseCase(twoCurrent());
        await fixture.useCase.execute(LIST, NOW);
        fixture.rerunService.rerun.mockClear();

        // Те же версии — пропуск.
        await fixture.useCase.execute(LIST, NOW);
        expect(fixture.rerunService.rerun).not.toHaveBeenCalled();

        // Правило обрыва связи действует на презентации — у записей его нет.
        fixture.settingsService.resolve.mockResolvedValue({
            allowedUserIds: [317],
            deepAnalysisModel: 'gpt-x',
            analysisRules: ['connection_lost'],
        });
        await fixture.useCase.execute(LIST, NOW);
        expect(fixture.rerunService.rerun).toHaveBeenCalledTimes(2);
    });

    it('dryRun после боевого прогона пишет свой статус (ключ с :dry), боевой не затирает', async () => {
        const fixture = makeUseCase(twoCurrent());
        await fixture.useCase.execute(LIST, NOW);
        await fixture.useCase.execute({ ...LIST, dryRun: true }, NOW);

        const statuses = fixture.ofType('call-report-reanalysis-run');
        expect(statuses.map(record => record.activity_id)).toEqual([
            RUN_KEY,
            `${RUN_KEY}:dry`,
        ]);
        expect(statuses[0].user_result).toMatchObject({
            dryRun: false,
            done: 2,
            finished: true,
            runKey: RUN_KEY,
        });
        expect(statuses[1].user_result).toMatchObject({
            dryRun: true,
            done: 0,
            candidates: 0,
            skippedBy: expect.objectContaining({ doneInRun: 2 }) as unknown,
        });
    });
});
