import { Logger } from '@nestjs/common';
import type { MethodologyPreviewState } from '@lib/call-lib/call-report/methodology';
import { CallFocusAnalysisService } from '../services/call-focus-analysis.service';
import { MethodologyPreviewUseCase } from '../use-cases/methodology-preview.use-case';
import { noLongCall } from './call-long-input.fake';
import {
    GROUP_SEGMENTS,
    GROUPED_CONFIG,
    groupAnswer,
    schemaCodes,
} from './methodology-groups.fixture';

const DOMAIN = 'new.bitrix24.ru';
const PREVIEW_ID = '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f';
const USAGE = { promptTokens: 9000, completionTokens: 400, totalTokens: 9400 };

/**
 * Проверка черновика методики с новыми полями (01.12.2026) — так новые
 * пункты будут проверять на проде: черновик приходит из админки сырым
 * JSON (вид пункта, слова клиента, группы, режим групп), проход идёт
 * настоящим сервисом разбора, модель подставная.
 */
function makeUseCase(failGroup?: string) {
    const llm = {
        structuredCompletionWithUsage: jest.fn(
            (
                _system: string,
                _user: string,
                _schemaName: string,
                schema: unknown,
            ): Promise<unknown> =>
                failGroup !== undefined &&
                schemaCodes(schema).includes(failGroup)
                    ? Promise.reject(new Error('таймаут'))
                    : Promise.resolve({
                          result: groupAnswer(schema),
                          usage: USAGE,
                          model: 'bitrix/bitrixgpt-5.5',
                      }),
        ),
        reportExhausted: jest.fn().mockResolvedValue(undefined),
    };
    const focusAnalysis = new CallFocusAnalysisService(
        llm as never,
        {
            collect: jest.fn((_domain: string, requests: { kind: string }[]) =>
                Promise.resolve(
                    requests.map(request => ({
                        kind: request.kind,
                        text: '',
                        chars: 0,
                        truncated: false,
                    })),
                ),
            ),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                types: {
                    presentation: {
                        title: 'Презентация',
                        focus: 'показ',
                        sectionRelevance: {},
                        talkRatioNorm: { min: 30, max: 60 },
                        questionsNorm: null,
                        knowledgeKind: 'call-analysis-presentation',
                    },
                },
            }),
        } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ withCheckPresentation: false }),
        } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ presentationStrictness: 'strict' }),
        } as never,
        { resolve: jest.fn() } as never,
        noLongCall() as never,
    );
    const states: MethodologyPreviewState[] = [];
    const useCase = new MethodologyPreviewUseCase(
        {
            write: jest.fn((state: MethodologyPreviewState) => {
                states.push(state);
                return Promise.resolve(state);
            }),
        } as never,
        {
            findPipelineById: jest.fn().mockResolvedValue({
                id: '184523',
                domain: DOMAIN,
                segments: GROUP_SEGMENTS,
                text: '',
            }),
        } as never,
        {
            findByTranscriptionIds: jest.fn().mockResolvedValue([
                {
                    id: '900',
                    type: 'agent-analysis',
                    status: 'done',
                    transcription_id: '184523',
                    user_result: {
                        callType: 'presentation',
                        score: 8,
                        sections: [
                            {
                                section: 'PRESENTATION',
                                relevance: 100,
                                score: 8,
                            },
                        ],
                        // Шаг полный — ограничители ядра о шаге молчат.
                        nextStep: {
                            set: true,
                            date: '2026-12-05',
                            time: '11:00',
                            goal: 'решение директора',
                        },
                    },
                },
            ]),
        } as never,
        focusAnalysis,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        { resolve: jest.fn().mockResolvedValue({}) } as never,
    );
    const execute = () =>
        useCase.execute({
            previewId: PREVIEW_ID,
            domain: DOMAIN,
            transcriptionId: '184523',
            config: GROUPED_CONFIG,
        });
    return { execute, llm, states };
}

describe('проверка черновика методики: вид пункта, слова клиента, группы', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('черновик в режиме групп: запрос на группу, ошибки отдельно от доли, время по цитате, ограничитель на ошибку', async () => {
        const { execute, llm } = makeUseCase();

        const state = await execute();

        expect(state.status).toBe('done');
        // Три группы пунктов и спирали — четыре запроса.
        expect(llm.structuredCompletionWithUsage).toHaveBeenCalledTimes(4);
        const result = state.result;
        expect(result?.tokens).toBe(4 * 9400);
        const methodology = result?.methodology;
        // Проверки: needs done, client_wants done, price done, step missed,
        // правило «шаг назначен» необязательное → 3 из 4.
        expect(methodology?.checkpointsDone).toBe(3);
        expect(methodology?.checkpointsTotal).toBe(4);
        // Ошибка «подменил демо» была.
        expect(methodology?.errorsFound).toBe(1);
        expect(methodology?.errorsChecked).toBe(1);
        expect(methodology?.groupsUnchecked).toBeUndefined();
        expect(methodology?.spiralsFull).toBe(1);
        // Пункты — в порядке конфига, время — по цитате в репликах.
        expect(
            methodology?.checkpoints.map(item => [
                item.code,
                item.status,
                item.kind ?? 'check',
                item.subject ?? 'manager',
                item.startSec,
            ]),
        ).toEqual([
            ['pres.needs', 'done', 'check', 'manager', 60],
            ['pres.demo_swap', 'done', 'error', 'manager', 180],
            ['pres.client_wants', 'done', 'check', 'client', 120],
            ['pres.price', 'done', 'check', 'manager', null],
            ['pres.step', 'missed', 'check', 'manager', null],
            ['pres.step_rule', 'done', 'check', 'manager', null],
        ]);
        // Ограничитель «подменил демо» (checkpoint_done ошибки) срезал итог.
        expect(result?.capsTriggered.map(cap => cap.code)).toContain(
            'cap.demo_swap',
        );
        expect(result?.scoreBefore).toBe(8);
        expect(result?.scoreAfter).toBe(4);
    });

    it('группа сорвалась и на повторе — проверка готова, её пункты «не проверено», группа в списке непроверенных', async () => {
        const { execute, llm } = makeUseCase('pres.demo_swap');

        const state = await execute();

        expect(state.status).toBe('done');
        // Четыре запроса и один повтор группы demo.
        expect(llm.structuredCompletionWithUsage).toHaveBeenCalledTimes(5);
        const methodology = state.result?.methodology;
        expect(methodology?.groupsUnchecked).toEqual(['demo']);
        expect(
            methodology?.checkpoints
                .filter(item =>
                    ['pres.demo_swap', 'pres.step'].includes(item.code),
                )
                .map(item => [item.status, item.unchecked]),
        ).toEqual([
            ['not_applicable', true],
            ['not_applicable', true],
        ]);
        expect(methodology?.errorsChecked).toBe(0);
        // Ошибка не проверена — ограничитель на неё не сработал.
        expect(state.result?.scoreAfter).toBe(8);
        expect(state.result?.tokens).toBe(3 * 9400);
    });
});
