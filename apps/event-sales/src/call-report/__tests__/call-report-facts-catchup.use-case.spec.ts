import { Logger } from '@nestjs/common';
import { fakeGateway } from '../conversation/__tests__/conversation-model.fixture';
import { CallFactsCatchupService } from '../services/call-facts-catchup.service';
import { CallReportFactsCatchupStatusService } from '../services/call-report-facts-catchup-status.service';
import { CallReportReanalysisReportService } from '../services/call-report-reanalysis-report.service';
import {
    alternatingLabels,
    callArg,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import { CallReportFactsCatchupUseCase } from '../use-cases/call-report-facts-catchup.use-case';
import { noLongCall } from './call-long-input.fake';

/**
 * Догон фактов, ход прогона на памяти вместо БД: dryRun считает и
 * оценивает без модели; боевой прогон дописывает факты в ту же запись
 * разбора, пишет запись расхода и статус; сбой модели — в счётчик, без
 * продолжения; квота ставит продолжение той же нагрузкой.
 */
const DOMAIN = 'gsr.bitrix24.ru';
const PERIOD = { domain: DOMAIN, from: '2026-10-01', to: '2026-10-31' };
const NOW = new Date('2026-11-10T06:00:00Z');

const containing = (value: Record<string, unknown>): unknown =>
    expect.objectContaining(value) as unknown;

const liteRow = (id: string) => ({
    id,
    domain: DOMAIN,
    callStartedAt: new Date('2026-10-10T10:00:00Z'),
    durationSec: '600',
    entityType: 'deal',
    entityId: '5',
    userId: '317',
    createdAt: new Date('2026-10-10T10:30:00Z'),
});

const oldRecord = (
    id: string,
    transcriptionId: string,
    userResult: Record<string, unknown>,
) => ({
    id,
    type: 'agent-analysis',
    status: 'done',
    transcription_id: transcriptionId,
    user_result: userResult,
    activity_id: 'a-old',
    user_id: 317,
    tokens_count: 0,
    price: 0,
});

const FACTS = {
    outcome: 'refused',
    issues: [],
    prices: [],
    upsell: { attempted: false, kind: null, what: null },
    selfIntro: { introduced: true, companyNamed: true, offerQuestion: 'none' },
    nextStepKind: null,
    objectionTopics: [],
};

interface KeyFilter {
    transcriptionIds?: string[];
    activityIds?: string[];
}

function makeUseCase(
    options: {
        rows?: ReturnType<typeof liteRow>[];
        records?: Record<string, unknown>[];
        recentAnalyses?: { tokens_count: number; price: number }[];
        facts?: 'ok' | 'null' | 'throw';
        /** Свой сервис догона вместо подставного. */
        factsService?: unknown;
    } = {},
) {
    const db: Record<string, unknown>[] = [...(options.records ?? [])];
    let nextId = 100;
    const aiService = {
        findByDomainTypeKeys: jest.fn(
            (_domain: string, type: string, keys: KeyFilter) =>
                Promise.resolve(
                    db.filter(
                        record =>
                            record.type === type &&
                            ((keys.transcriptionIds?.includes(
                                String(record.transcription_id),
                            ) ??
                                false) ||
                                (keys.activityIds?.includes(
                                    String(record.activity_id),
                                ) ??
                                    false)),
                    ),
                ),
        ),
        findByDomainTypesInPeriod: jest.fn((_domain: string, types: string[]) =>
            Promise.resolve(
                types.includes('agent-analysis')
                    ? (options.recentAnalyses ?? [])
                    : db.filter(record => types.includes(String(record.type))),
            ),
        ),
        create: jest.fn((dto: Record<string, unknown>) => {
            const record = { id: String(nextId++), ...dto };
            db.push(record);
            return Promise.resolve({ id: record.id });
        }),
        update: jest.fn((id: string, patch: Record<string, unknown>) => {
            const record = db.find(item => item.id === id);
            if (record) Object.assign(record, patch);
            return Promise.resolve({});
        }),
    };
    const facts = {
        run: jest.fn(() => {
            if (options.facts === 'throw') {
                return Promise.reject(new Error('модель лежит'));
            }
            if (options.facts === 'null') return Promise.resolve(null);
            return Promise.resolve({
                row: {},
                facts: FACTS,
                usage: { tokens_count: 700, price: 0.35 },
                model: 'gpt-x',
                provider: 'vibecode',
            });
        }),
    };
    const queueDispatcher = {
        dispatch: jest.fn().mockResolvedValue({ id: null }),
    };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue({
            deepAnalysisModel: null,
            speakerLabelsEnabled: false,
        }),
    };
    const useCase = new CallReportFactsCatchupUseCase(
        aiService as never,
        {
            findDoneInPeriodLite: jest
                .fn()
                .mockResolvedValue(options.rows ?? []),
        } as never,
        (options.factsService ?? facts) as never,
        new CallReportFactsCatchupStatusService(aiService as never),
        new CallReportReanalysisReportService(aiService as never),
        settingsService as never,
        queueDispatcher as never,
    );
    const ofType = (type: string) => db.filter(record => record.type === type);
    return { useCase, db, facts, queueDispatcher, ofType, settingsService };
}

describe('CallReportFactsCatchupUseCase', () => {
    afterEach(() => jest.restoreAllMocks());

    it('dryRun: кандидаты без фактов и оценка по полным разборам, модель не зовётся', async () => {
        const { useCase, facts, ofType } = makeUseCase({
            rows: [liteRow('t-1'), liteRow('t-2')],
            records: [
                oldRecord('1', 't-1', { weightedScore: 70 }),
                oldRecord('2', 't-2', { outcome: null, selfIntro: {} }),
            ],
            recentAnalyses: [{ tokens_count: 4000, price: 2 }],
        });

        const result = await useCase.execute({ ...PERIOD, dryRun: true }, NOW);

        expect(facts.run).not.toHaveBeenCalled();
        expect(result).toMatchObject({
            dryRun: true,
            candidates: 1,
            skipped: 1,
            done: 0,
        });
        const [status] = ofType('call-report-facts-catchup-run');
        expect(status.user_result).toMatchObject({
            finished: true,
            candidates: 1,
            skippedBy: { hasFacts: 1 },
            // Полный разбор — пять вызовов (четыре фокуса и синтез): 4000 / 5.
            estimate: containing({ avgTokens: 800, estimatedPrice: 0.4 }),
        });
    });

    it('боевой прогон: факты в той же записи, запись расхода, статус и итог', async () => {
        const { useCase, db, facts, queueDispatcher, ofType } = makeUseCase({
            rows: [liteRow('t-1')],
            records: [
                oldRecord('1', 't-1', {
                    weightedScore: 70,
                    versions: { prompt: 'focus-v2.4-2026-10-20' },
                }),
            ],
        });

        const result = await useCase.execute(PERIOD, NOW);

        expect(facts.run).toHaveBeenCalledWith(
            containing({ transcriptionId: 't-1', model: null }),
        );
        const analysis = db.find(record => record.id === '1');
        expect(analysis?.status).toBe('done');
        expect(analysis?.user_result).toMatchObject({
            weightedScore: 70,
            versions: { prompt: 'focus-v2.4-2026-10-20' },
            outcome: 'refused',
            selfIntro: FACTS.selfIntro,
            factsCatchup: containing({
                version: 'facts-v1-2026-11-10',
                model: 'gpt-x',
            }),
        });
        expect(ofType('agent-analysis-facts')).toEqual([
            containing({
                transcription_id: 't-1',
                tokens_count: 700,
                price: 0.35,
                user_id: 317,
                user_result: containing({
                    sourceRecordId: '1',
                    groups: ['movement', 'form'],
                }),
            }),
        ]);
        expect(result).toMatchObject({
            done: 1,
            failed: 0,
            tokens: 700,
            price: 0.35,
            continuedWith: null,
        });
        expect(
            ofType('call-report-facts-catchup-run')[0].user_result,
        ).toMatchObject({
            finished: true,
            done: 1,
            total: 1,
        });
        expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('сбой модели: запись разбора не тронута, сбой в счётчике, продолжения нет', async () => {
        const { useCase, db, queueDispatcher, ofType } = makeUseCase({
            rows: [liteRow('t-1'), liteRow('t-2')],
            records: [
                oldRecord('1', 't-1', { weightedScore: 70 }),
                oldRecord('2', 't-2', { weightedScore: 60 }),
            ],
            facts: 'throw',
        });

        const result = await useCase.execute({ ...PERIOD, quota: 1 }, NOW);

        expect(db.find(record => record.id === '1')?.user_result).toEqual({
            weightedScore: 70,
        });
        expect(result).toMatchObject({
            done: 0,
            failed: 1,
            continuedWith: null,
        });
        expect(
            ofType('call-report-facts-catchup-run')[0].user_result,
        ).toMatchObject({
            lastError: 'модель лежит',
            finished: true,
        });
        expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('ответ модели не той формы — сбой с понятной причиной', async () => {
        const { useCase } = makeUseCase({
            rows: [liteRow('t-1')],
            records: [oldRecord('1', 't-1', { weightedScore: 70 })],
            facts: 'null',
        });

        const result = await useCase.execute(PERIOD, NOW);

        expect(result).toMatchObject({ done: 0, failed: 1 });
    });

    it('квота исчерпана при оставшихся кандидатах — продолжение той же нагрузкой', async () => {
        const { useCase, queueDispatcher, ofType } = makeUseCase({
            rows: [liteRow('t-1'), liteRow('t-2')],
            records: [
                oldRecord('1', 't-1', { weightedScore: 70 }),
                oldRecord('2', 't-2', { weightedScore: 60 }),
            ],
        });

        const result = await useCase.execute({ ...PERIOD, quota: 1 }, NOW);

        const jobId = `call-report-facts-catchup:${DOMAIN}:2026-10-01:2026-10-31:run:part-2`;
        expect(queueDispatcher.dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-facts-catchup',
            { ...PERIOD, quota: 1, part: 2 },
            jobId,
            containing({ attempts: 1, removeOnComplete: true }),
        );
        expect(result).toMatchObject({
            processed: 1,
            done: 1,
            continuedWith: jobId,
        });
        expect(
            ofType('call-report-facts-catchup-run')[0].user_result,
        ).toMatchObject({
            finished: false,
            continuedWith: jobId,
        });
    });
});

describe('CallReportFactsCatchupUseCase: лимит в рублях и ночной итог', () => {
    afterEach(() => jest.restoreAllMocks());

    it('лимит достигнут после первого звонка: второй не берётся, продолжения нет, итог ночи в Telegram', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { useCase, facts, queueDispatcher, ofType } = makeUseCase({
            rows: [liteRow('t-1'), liteRow('t-2')],
            records: [
                oldRecord('1', 't-1', { weightedScore: 70 }),
                oldRecord('2', 't-2', { weightedScore: 60 }),
            ],
        });

        const result = await useCase.execute(
            { ...PERIOD, budgetRub: 0.3, requestedBy: 'nightly' },
            NOW,
        );

        expect(facts.run).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({
            done: 1,
            processed: 1,
            continuedWith: null,
        });
        expect(
            ofType('call-report-facts-catchup-run')[0].user_result,
        ).toMatchObject({
            budgetRub: 0.3,
            budgetHit: true,
            finished: true,
        });
        expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('🌙 Ночной догон фактов gsr.bitrix24.ru'),
            { telegram: true },
        );
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('лимит исчерпан'),
            { telegram: true },
        );
    });

    it('кнопка без лимита: итог ночи в Telegram не шлётся', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { useCase } = makeUseCase({
            rows: [liteRow('t-1')],
            records: [oldRecord('1', 't-1', { weightedScore: 70 })],
        });

        await useCase.execute(PERIOD, NOW);

        expect(log).not.toHaveBeenCalledWith(
            expect.stringContaining('🌙'),
            expect.anything(),
        );
    });
});

/** 16.11.2026: лимит ночного догона в звонках — рублёвый при бесплатных моделях не срабатывает. */
describe('CallReportFactsCatchupUseCase: лимит в звонках', () => {
    afterEach(() => jest.restoreAllMocks());

    const threeCalls = () =>
        makeUseCase({
            rows: [liteRow('t-1'), liteRow('t-2'), liteRow('t-3')],
            records: [
                oldRecord('1', 't-1', { weightedScore: 70 }),
                oldRecord('2', 't-2', { weightedScore: 60 }),
                oldRecord('3', 't-3', { weightedScore: 50 }),
            ],
        });

    it('берётся не больше лимита звонков, продолжение не ставится, в итоге ночи лимит назван', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { useCase, facts, queueDispatcher, ofType } = threeCalls();

        const result = await useCase.execute(
            { ...PERIOD, maxCalls: 2, requestedBy: 'nightly' },
            NOW,
        );

        expect(facts.run).toHaveBeenCalledTimes(2);
        expect(result).toMatchObject({ done: 2, continuedWith: null });
        expect(
            ofType('call-report-facts-catchup-run')[0].user_result,
        ).toMatchObject({ maxCalls: 2, budgetHit: true, finished: true });
        expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('(лимит 2 звонков за ночь)'),
            { telegram: true },
        );
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('лимит исчерпан'),
            { telegram: true },
        );
    });

    it('лимит больше числа кандидатов — догоняются все, лимит не исчерпан', async () => {
        const { useCase, facts, ofType } = threeCalls();

        await useCase.execute({ ...PERIOD, maxCalls: 10 }, NOW);

        expect(facts.run).toHaveBeenCalledTimes(3);
        expect(
            ofType('call-report-facts-catchup-run')[0].user_result,
        ).toMatchObject({ maxCalls: 10, budgetHit: false, finished: true });
    });
});

describe('CallReportFactsCatchupUseCase: разметка говорящих выключена (T1)', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    /** Боевой прогон на настоящем сервисе догона — с разметкой или без неё. */
    async function runWith(labelled: boolean) {
        const store = {
            findPipelineById: jest
                .fn()
                .mockResolvedValue(rowWith(unlabelledSegments(2))),
            saveSegments: jest.fn(),
        };
        const llm = {
            structuredCompletionWithUsage: jest.fn().mockResolvedValue({
                result: FACTS,
                usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
                model: 'gpt-x',
                provider: 'vibecode',
            }),
        };
        const labelling = fakeGateway(alternatingLabels);
        const factsService = new CallFactsCatchupService(
            store as never,
            llm as never,
            {
                build: jest.fn().mockResolvedValue({}),
                renderForPrompt: jest.fn().mockReturnValue(''),
            } as never,
            { resolvePricing: jest.fn().mockResolvedValue(1) } as never,
            noLongCall() as never,
            undefined,
            labelled
                ? new SpeakerLabelsService(
                      labelling.gateway as never,
                      store as never,
                  )
                : undefined,
        );
        const env = makeUseCase({
            rows: [liteRow('t-1')],
            records: [oldRecord('1', 't-1', { weightedScore: 70 })],
            factsService,
        });
        await env.useCase.execute(PERIOD, NOW);

        return { ...env, store, llm, labelling };
    }

    it('с настоящей разметкой — столько же чтений настроек и строк, тот же вход модели, ни разметки, ни записи', async () => {
        const before = await runWith(false);
        const after = await runWith(true);

        expect(after.settingsService.resolve).toHaveBeenCalledTimes(
            before.settingsService.resolve.mock.calls.length,
        );
        expect(after.store.findPipelineById).toHaveBeenCalledTimes(
            before.store.findPipelineById.mock.calls.length,
        );
        expect(callArg(after.llm.structuredCompletionWithUsage, 1)).toBe(
            callArg(before.llm.structuredCompletionWithUsage, 1),
        );
        expect(after.labelling.calls).toHaveLength(0);
        expect(after.store.saveSegments).not.toHaveBeenCalled();
    });
});
