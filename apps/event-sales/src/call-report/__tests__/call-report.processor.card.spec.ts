import { CallReportProcessor } from '../queue/call-report.processor';

/**
 * Звонок без сделки и лида, догон прошлого (30.11.2026) и портал с
 * выключенными карточками: разбор пишется только в базу — без базового
 * элемента смарта, карточки и записей в таймлайне (алерт РОПу — только по
 * своему флагу skipAlerts). Обычный звонок по сделке — как всегда.
 */
const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 101,
    dealId: 555,
    durationSec: 700,
};

const makeJob = (data: Record<string, unknown>) =>
    ({ id: 'job-1', data, opts: { attempts: 2 }, attemptsMade: 0 }) as never;

const makeDeps = () => {
    const pipeline = {
        executeAnalyze: jest.fn().mockResolvedValue({
            transcriptionId: '42',
            provider: 'yandex',
            resumeSaved: true,
            recomendationSaved: true,
            callType: 'cold',
        }),
    };
    const baseItem = { createBaseItem: jest.fn().mockResolvedValue(777) };
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: null }),
    };
    const alerts = {
        notifyIfNeeded: jest.fn().mockResolvedValue({
            status: 'skipped',
            kind: null,
            delivered: [],
        }),
    };
    const processor = new CallReportProcessor(
        pipeline as never,
        { dispatch: jest.fn().mockResolvedValue({}) } as never,
        baseItem as never,
        { run: jest.fn() } as never,
        {
            runWithOutcome: jest.fn().mockResolvedValue({
                analysis: { callType: 'cold', score: 8 },
                providerFailure: false,
            }),
        } as never,
        {
            build: jest.fn().mockResolvedValue({
                certainty: 'naked',
                history: [],
                identity: [],
            }),
            renderForPrompt: jest.fn().mockReturnValue('КОНТЕКСТ'),
        } as never,
        analysisIntake as never,
        { run: jest.fn() } as never,
        {
            findPipelineById: jest
                .fn()
                .mockResolvedValue({ id: '42', text: 'алло, здравствуйте' }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                deepAnalysisEnabled: true,
                deepAnalysisModel: null,
                complianceReviewEnabled: false,
            }),
        } as never,
        {
            find: jest.fn().mockResolvedValue({ relatedReportIds: [] }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
        alerts as never,
    );
    return { processor, baseItem, analysisIntake, alerts };
};

const analyze = (
    processor: CallReportProcessor,
    extra: Record<string, unknown>,
) =>
    processor.handleAnalyze(
        makeJob({ ...PAYLOAD, transcriptionId: '42', ...extra }),
    );

describe('CallReportProcessor: карточка и алерты', () => {
    it('сделка с createSmartItem — базовый элемент создаётся, разбор принимается как всегда (3 параметра)', async () => {
        const { processor, baseItem, analysisIntake } = makeDeps();
        await analyze(processor, { createSmartItem: true });
        expect(baseItem.createBaseItem).toHaveBeenCalledTimes(1);
        expect(analysisIntake.intake.mock.calls[0]).toHaveLength(3);
    });

    it.each([
        ['компания', { entityType: 'company', dealId: 22 }],
        ['контакт', { entityType: 'contact', dealId: 11 }],
        ['без сущности', { entityType: 'none', dealId: 0 }],
    ])(
        'звонок «%s»: базового элемента нет, разбор принимается в режиме «только в базу»',
        async (_name, entity) => {
            const { processor, baseItem, analysisIntake } = makeDeps();
            await analyze(processor, {
                ...entity,
                createSmartItem: true,
                skipCard: true,
            });
            expect(baseItem.createBaseItem).not.toHaveBeenCalled();
            expect(analysisIntake.intake).toHaveBeenCalledWith(
                '42',
                'call-report-analyzer',
                expect.anything(),
                null,
                null,
                { skipCard: true },
            );
        },
    );

    it('даже без флага skipCard звонок без сделки и лида карточки не получает', async () => {
        const { processor, baseItem, analysisIntake } = makeDeps();
        await analyze(processor, {
            entityType: 'company',
            dealId: 22,
            createSmartItem: true,
        });
        expect(baseItem.createBaseItem).not.toHaveBeenCalled();
        expect((analysisIntake.intake.mock.calls as unknown[][])[0][5]).toEqual(
            {
                skipCard: true,
            },
        );
    });

    it('догон: сделка с флагом skipCard — без базового элемента и карточки', async () => {
        const { processor, baseItem, analysisIntake } = makeDeps();
        await analyze(processor, { createSmartItem: true, skipCard: true });
        expect(baseItem.createBaseItem).not.toHaveBeenCalled();
        expect((analysisIntake.intake.mock.calls as unknown[][])[0][5]).toEqual(
            {
                skipCard: true,
            },
        );
    });

    it.each([
        ['сделка', { entityType: 'deal', dealId: 555 }],
        ['лид', { entityType: 'lead', dealId: 66 }],
    ])(
        'карточки выключены на портале, «%s»: ни базового элемента, ни карточки разбора и таймлайна; алерт РОПу — как всегда',
        async (_name, entity) => {
            const { processor, baseItem, analysisIntake, alerts } = makeDeps();
            await analyze(processor, {
                ...entity,
                createSmartItem: false,
                skipCard: true,
            });
            expect(baseItem.createBaseItem).not.toHaveBeenCalled();
            expect(analysisIntake.intake).toHaveBeenCalledWith(
                '42',
                'call-report-analyzer',
                expect.anything(),
                null,
                null,
                { skipCard: true },
            );
            expect(alerts.notifyIfNeeded).toHaveBeenCalledTimes(1);
        },
    );

    it('ручной скан без базового элемента (createSmartItem: false, без skipCard) — карточку создаёт разбор, как раньше', async () => {
        const { processor, baseItem, analysisIntake } = makeDeps();
        await analyze(processor, { createSmartItem: false });
        expect(baseItem.createBaseItem).not.toHaveBeenCalled();
        expect(analysisIntake.intake.mock.calls[0]).toHaveLength(3);
    });

    it('повторное распознавание звонка без сделки: оба флага приёма вместе', async () => {
        const { processor, analysisIntake } = makeDeps();
        await analyze(processor, {
            entityType: 'contact',
            dealId: 11,
            retranscribe: true,
        });
        expect((analysisIntake.intake.mock.calls as unknown[][])[0][5]).toEqual(
            {
                ignoreSuperseded: true,
                skipCard: true,
            },
        );
    });

    it('алерт РОПу по риску в разборе — как всегда; в догоне прошлого (skipAlerts) не шлётся', async () => {
        const regular = makeDeps();
        await analyze(regular.processor, {});
        expect(regular.alerts.notifyIfNeeded).toHaveBeenCalledTimes(1);

        const catchUp = makeDeps();
        await analyze(catchUp.processor, { skipAlerts: true });
        expect(catchUp.alerts.notifyIfNeeded).not.toHaveBeenCalled();
    });
});
