import { Logger } from '@nestjs/common';
import type { TranscriptSegment } from '@lib/call-lib';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { fakeGateway } from '../conversation/__tests__/conversation-model.fixture';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import {
    alternatingLabels,
    callArg,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import { CallReportRetestUseCase } from '../use-cases/call-report-retest.use-case';

/**
 * Test-retest и подписи говорящих: повтор идёт через настоящие сервисы
 * повторного прогона и разметки в том же режиме, что исходный разбор (T3):
 * без метки — без подписей, с меткой — сохранённые подписи; модель на
 * разметку не зовётся, в базу ничего не пишется. Запись повтора несёт обе
 * метки, а пара «с подписями ↔ без подписей» в согласие не идёт и считается
 * отдельно (R6).
 */

const DOMAIN = 'april.bitrix24.ru';
const NOW = new Date('2026-09-25T10:00:00.000Z');

const analysis = (extra?: Record<string, unknown>) => ({
    callType: 'presentation',
    productive: true,
    weightedScore: 70,
    sections: [{ section: 'NEEDS', relevance: 100, score: 7 }],
    versions: { prompt: CALL_REPORT_PROMPT_VERSION },
    summary: 'резюме',
    ...(extra ? { extra } : {}),
});

function makeUseCase(options: {
    originalLabelled: boolean;
    /** Сегменты строки в базе сейчас. */
    segments: TranscriptSegment[];
    /** Настройка портала speakerLabelsEnabled; по умолчанию включена. */
    enabled?: boolean;
}) {
    const created: Record<string, unknown>[] = [];
    const aiService = {
        findByDomainTypesInPeriod: jest.fn().mockResolvedValue([
            {
                id: '1',
                type: 'agent-analysis',
                transcription_id: 't-1',
                status: 'done',
                user_result: analysis(
                    options.originalLabelled
                        ? { speakerLabels: true }
                        : undefined,
                ),
            },
        ]),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        findByDomainTypeKeys: jest.fn().mockResolvedValue([]),
        create: jest.fn((dto: Record<string, unknown>) => {
            created.push(dto);
            return Promise.resolve({ id: String(created.length) });
        }),
        update: jest.fn().mockResolvedValue({}),
    };
    const row = rowWith(options.segments, { id: 't-1', domain: DOMAIN });
    const store = {
        findPipelineById: jest.fn().mockResolvedValue(row),
        saveSegments: jest.fn().mockResolvedValue(true),
    };
    const model = fakeGateway(alternatingLabels);
    const speakerLabels = new SpeakerLabelsService(
        model.gateway as never,
        store as never,
    );
    const prepareRow = jest.spyOn(speakerLabels, 'prepareRow');
    const focusAnalysis = {
        run: jest.fn().mockResolvedValue({ ...analysis(), summary: 'повтор' }),
    };
    const rerunService = new CallAnalysisRerunService(
        store as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        {
            resolvePricing: jest
                .fn()
                .mockResolvedValue({ perThousand: 1, byProvider: {} }),
        } as never,
        undefined,
        speakerLabels,
    );
    const useCase = new CallReportRetestUseCase(
        aiService as never,
        rerunService,
        {
            resolve: jest.fn().mockResolvedValue({
                deepAnalysisModel: null,
                speakerLabelsEnabled: options.enabled ?? true,
                ownOrgNames: [],
            }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({ codes: ['presentation'] }),
        } as never,
    );

    return { useCase, created, store, model, prepareRow, focusAnalysis };
}

type Env = ReturnType<typeof makeUseCase>;

/** Повтор не размечал моделью и ничего не писал в строку расшифровки. */
function expectNoLabelling(env: Env): void {
    expect(env.model.calls).toHaveLength(0);
    expect(env.store.saveSegments).not.toHaveBeenCalled();
}

const retestOf = (env: Env) =>
    env.created.find(record => record.type === 'agent-analysis-retest') as {
        user_result: Record<string, unknown>;
    };

describe('CallReportRetestUseCase: подписи говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('исходный разбор без метки — повтор без подписей (none)', () => {
        it.each([
            [
                'в строке подписей нет — модель не размечает',
                unlabelledSegments(2),
            ],
            [
                'подписи в строке сохранены позже — не берутся',
                labelledSegments(2),
            ],
        ])('%s; пара сравнима', async (_title, segments) => {
            const env = makeUseCase({ originalLabelled: false, segments });

            const result = await env.useCase.execute({ domain: DOMAIN }, NOW);

            expect(env.prepareRow.mock.calls[0][2]).toBe('none');
            expect(callArg(env.focusAnalysis.run, 1)).not.toMatch(
                /Менеджер|Клиент/,
            );
            expectNoLabelling(env);
            expect(result).toMatchObject({
                rerun: 1,
                pairs: 1,
                speakerLabelsMismatch: 0,
            });
            expect(retestOf(env).user_result).not.toHaveProperty(
                'retestSpeakerLabels',
            );
        });
    });

    it('исходный разбор с меткой — сохранённые подписи (stored), без новой разметки; пара сравнима', async () => {
        const env = makeUseCase({
            originalLabelled: true,
            segments: labelledSegments(2),
        });

        const result = await env.useCase.execute({ domain: DOMAIN }, NOW);

        expect(env.prepareRow.mock.calls[0][2]).toBe('stored');
        expect(callArg(env.focusAnalysis.run, 1)).toContain(
            'Менеджер: Фраза 0',
        );
        expectNoLabelling(env);
        expect(result).toMatchObject({ pairs: 1, speakerLabelsMismatch: 0 });
        expect(retestOf(env).user_result).toMatchObject({
            extra: { speakerLabels: true },
            retestSpeakerLabels: { original: true, rerun: true },
        });
    });

    it('исходный разбор с меткой, а разметку выключили — повтор без подписей, пара не в согласии', async () => {
        const env = makeUseCase({
            originalLabelled: true,
            segments: labelledSegments(2),
            enabled: false,
        });

        const result = await env.useCase.execute({ domain: DOMAIN }, NOW);

        expectNoLabelling(env);
        expect(retestOf(env).user_result).toMatchObject({
            retestSpeakerLabels: { original: true, rerun: false },
        });
        expect(result).toMatchObject({
            rerun: 1,
            pairs: 0,
            speakerLabelsMismatch: 1,
            reused: 0,
            reportId: null,
        });
    });
});
