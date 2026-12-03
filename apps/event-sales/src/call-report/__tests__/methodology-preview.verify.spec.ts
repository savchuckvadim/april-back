import { Logger } from '@nestjs/common';
import type { MethodologyPreviewState } from '@lib/call-lib/call-report/methodology';
import { QUOTE_CHECK_SCHEMA_NAME } from '../contracts/methodology-quote-check.contract';
import { CallFocusAnalysisService } from '../services/call-focus-analysis.service';
import { MethodologyPreviewUseCase } from '../use-cases/methodology-preview.use-case';
import { noLongCall } from './call-long-input.fake';
import {
    PLAIN_CONFIG,
    VERIFY_CONFIG,
    VERIFY_PASS_ANSWER,
    VERIFY_SEGMENTS,
    answerVerifyQuotes,
} from './methodology-verify.fixture';

const DOMAIN = 'new.bitrix24.ru';
const PREVIEW_ID = '3c1f2a9e-6f0e-4a59-9f2b-0f7a8c1d2e40';
const PASS_USAGE = {
    promptTokens: 9000,
    completionTokens: 400,
    totalTokens: 9400,
};
const QUOTES_USAGE = {
    promptTokens: 600,
    completionTokens: 40,
    totalTokens: 640,
};

/**
 * Проверка черновика с verify (02.12.2026) — так новую проверку вердиктов
 * будут смотреть на проде: черновик сырым JSON, проход и проверка цитат —
 * настоящим сервисом разбора, модель подставная.
 */
function makeUseCase(config: unknown) {
    const llm = {
        structuredCompletionWithUsage: jest.fn(
            (
                _system: string,
                user: string,
                schemaName: string,
            ): Promise<unknown> =>
                Promise.resolve(
                    schemaName === QUOTE_CHECK_SCHEMA_NAME
                        ? {
                              result: answerVerifyQuotes(user),
                              usage: QUOTES_USAGE,
                              model: 'bitrix/bitrixgpt-5.5',
                          }
                        : {
                              result: VERIFY_PASS_ANSWER,
                              usage: PASS_USAGE,
                              model: 'bitrix/bitrixgpt-5.5',
                          },
                ),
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
        { resolve: jest.fn().mockResolvedValue({ types: {} }) } as never,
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
    const useCase = new MethodologyPreviewUseCase(
        {
            write: jest.fn((state: MethodologyPreviewState) =>
                Promise.resolve(state),
            ),
        } as never,
        {
            findPipelineById: jest.fn().mockResolvedValue({
                id: '184524',
                domain: DOMAIN,
                segments: VERIFY_SEGMENTS,
                text: '',
            }),
        } as never,
        {
            findByTranscriptionIds: jest.fn().mockResolvedValue([
                {
                    id: '901',
                    type: 'agent-analysis',
                    status: 'done',
                    transcription_id: '184524',
                    user_result: { callType: 'presentation', score: 8 },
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
            transcriptionId: '184524',
            config,
        });
    const quoteCalls = () =>
        (llm.structuredCompletionWithUsage.mock.calls as unknown[][]).filter(
            call => call[2] === QUOTE_CHECK_SCHEMA_NAME,
        );
    return { execute, quoteCalls };
}

describe('проверка черновика методики: проверка вердиктов (verify)', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('черновик с verify: спорные пункты по репликам звонка и проверке цитат — «не знаем», токены с проверкой', async () => {
        const { execute, quoteCalls } = makeUseCase(VERIFY_CONFIG);

        const state = await execute();

        expect(state.status).toBe('done');
        expect(quoteCalls()).toHaveLength(1);
        const result = state.result;
        expect(result?.tokens).toBe(9400 + 640);
        expect(
            result?.methodology?.checkpoints.map(item => [
                item.code,
                item.disputeReasons ?? null,
                item.startSec,
            ]),
        ).toEqual([
            ['pres.needs', ['quote_not_proving'], 60],
            ['pres.client_wants', ['wrong_speaker'], 60],
            ['pres.step', ['quote_not_found'], null],
            ['pres.price', null, null],
            ['pres.demo_swap', null, 120],
        ]);
        // Спорные не в счёте и не штрафуют: ограничитель по спорной
        // потребности не срабатывает, оценка прежняя.
        expect(result?.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            checkpointsDisputed: 3,
        });
        expect(result?.capsTriggered.map(cap => cap.code)).not.toContain(
            'cap.no_needs',
        );
        expect(result?.scoreBefore).toBe(8);
        expect(result?.scoreAfter).toBe(8);
    });

    it('тот же черновик без verify — проверки нет, итог и токены прежние', async () => {
        const { execute, quoteCalls } = makeUseCase(PLAIN_CONFIG);

        const state = await execute();

        expect(quoteCalls()).toHaveLength(0);
        expect(state.result?.tokens).toBe(9400);
        expect(state.result?.methodology).toMatchObject({
            checkpointsDone: 4,
            checkpointsTotal: 4,
        });
        expect(state.result?.methodology?.checkpointsDisputed).toBeUndefined();
        expect(state.result?.scoreAfter).toBe(8);
    });
});
