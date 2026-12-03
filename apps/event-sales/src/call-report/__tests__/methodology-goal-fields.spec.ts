import {
    parseMethodology,
    type Methodology,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { AgentMethodologyOutcomeDto } from '../../agent-gate/dto/agent-analysis-request/agent-methodology.dto';
import {
    buildMethodologyPassPrompt,
    buildMethodologyPassSchema,
} from '../contracts/methodology-pass.contract';
import { buildMethodologyGroupRequests } from '../contracts/methodology-pass-groups.contract';
import { methodologyPassTagOf } from '../services/call-focus-methodology-stored.util';
import { buildMethodologyPreviewResult } from '../use-cases/methodology-preview.util';
import { GROUPED_CONFIG, GROUP_SEGMENTS } from './methodology-groups.fixture';

/** Тот же черновик с полями блока цели (03.12.2026). */
const GOAL_CONFIG = {
    ...GROUPED_CONFIG,
    checkpoints: GROUPED_CONFIG.checkpoints.map(checkpoint =>
        checkpoint.code === 'pres.step'
            ? { ...checkpoint, fail: 'Не назначил следующий шаг' }
            : checkpoint,
    ),
    groupTitles: { needs: 'Потребности', demo: 'Демонстрация' },
    goals: [
        {
            types: ['presentation'],
            title: 'Цель презентации',
            levels: [
                { code: 'min', title: 'Цель-минимум', checkpoint: 'pres.step' },
            ],
            causes: [
                {
                    criterion: 'pres.step',
                    checkpoints: ['pres.needs', 'pres.demo_swap'],
                },
            ],
        },
    ],
};

const parsed = (config: unknown): Methodology => {
    const result = parseMethodology(config);
    if (!result.ok) throw new Error(result.errors.join('; '));
    return result.value;
};

const resolvedOf = (methodology: Methodology): ResolvedMethodology => ({
    methodology,
    scope: 'portal',
    source: 'table',
    versionTag: `${methodology.code}@${methodology.version}`,
});

const PLAIN = parsed(GROUPED_CONFIG);
const WITH_GOAL = parsed(GOAL_CONFIG);

/** Ответ прохода: нужды и подмена демо — с цитатами, шаг не назначен. */
const PASS_OUTCOME = {
    result: {
        checkpoints: [
            {
                code: 'pres.needs',
                status: 'done',
                quote: 'Итак, вам важны практика и формы.',
            },
            {
                code: 'pres.client_wants',
                status: 'done',
                quote: 'Да, мы хотим работать с вашей системой.',
            },
            {
                code: 'pres.demo_swap',
                status: 'done',
                quote: 'Я вам просто пришлю демо-доступ, посмотрите сами.',
            },
            { code: 'pres.price', status: 'done', quote: null },
            { code: 'pres.step', status: 'missed', quote: null },
        ].map(item => ({ ...item, startSec: null, endSec: null })),
        spirals: [],
    },
    model: 'bitrix/bitrixgpt-5.5',
    tokens: 9000,
    talkRatioMax: 60,
};

const analysis = (): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        score: 7,
        sections: [{ section: 'PRESENTATION', relevance: 100, score: 7 }],
    }) as unknown as AgentCallAnalysisDto;

/** Ответ прохода, где шаг назначен: цель достигнута, прокола нет. */
const STEP_DONE_OUTCOME = {
    ...PASS_OUTCOME,
    result: {
        ...PASS_OUTCOME.result,
        checkpoints: PASS_OUTCOME.result.checkpoints.map(item =>
            item.code === 'pres.step'
                ? { ...item, status: 'done', quote: 'Встретимся в четверг.' }
                : item,
        ),
    },
};

const preview = (methodology: Methodology, outcome = PASS_OUTCOME) =>
    buildMethodologyPreviewResult(
        analysis(),
        'presentation',
        resolvedOf(methodology),
        outcome,
        GROUP_SEGMENTS,
    );

/** Итог методики через глобальный ValidationPipe приёма разбора. */
async function accepted(body: Record<string, unknown>): Promise<unknown> {
    const result: unknown = await createGlobalValidationPipe().transform(
        body,
        { type: 'body', metatype: AgentMethodologyOutcomeDto },
    );
    return JSON.parse(JSON.stringify(result));
}

const bodyOf = (methodology: unknown): Record<string, unknown> =>
    JSON.parse(JSON.stringify(methodology)) as Record<string, unknown>;

describe('поля блока цели: проход модели не меняется', () => {
    it('метка сохранённого ответа прохода та же — переразбора нет', () => {
        expect(methodologyPassTagOf(resolvedOf(WITH_GOAL))).toBe(
            methodologyPassTagOf(resolvedOf(PLAIN)),
        );
    });

    it('задание и схема ответа прохода — те же до символа', () => {
        const single: Methodology = { ...WITH_GOAL, passMode: 'single' };
        const singlePlain: Methodology = { ...PLAIN, passMode: 'single' };
        expect(buildMethodologyPassPrompt(single, 'presentation')).toBe(
            buildMethodologyPassPrompt(singlePlain, 'presentation'),
        );
        expect(buildMethodologyPassSchema(single, 'presentation')).toEqual(
            buildMethodologyPassSchema(singlePlain, 'presentation'),
        );
        expect(
            buildMethodologyGroupRequests(WITH_GOAL, 'presentation'),
        ).toEqual(buildMethodologyGroupRequests(PLAIN, 'presentation'));
    });
});

describe('поля блока цели: предпросмотр и приём разбора', () => {
    it('предпросмотр отдаёт группы, бейджи, названия групп и цель в result.methodology', () => {
        const methodology = preview(WITH_GOAL).methodology;
        expect(methodology?.groupTitles).toEqual({
            needs: 'Потребности',
            demo: 'Демонстрация',
        });
        expect(
            methodology?.checkpoints.find(item => item.code === 'pres.step'),
        ).toMatchObject({ group: 'demo', status: 'missed' });
        expect(methodology?.goal).toEqual({
            title: 'Цель презентации',
            achieved: null,
            levels: [
                {
                    code: 'min',
                    title: 'Цель-минимум',
                    achieved: false,
                    criteria: [{ checkpoint: 'pres.step', met: false }],
                    met: 0,
                    total: 1,
                },
            ],
            mainFailure: {
                level: 'min',
                criterion: 'pres.step',
                text: 'Не назначил следующий шаг',
                causes: [
                    {
                        checkpoint: 'pres.demo_swap',
                        text: 'Подменил совместный просмотр демо-доступом',
                    },
                ],
                circumstances: false,
            },
        });
    });

    it('приём разбора (whitelist глобального ValidationPipe) не срезает новые поля', async () => {
        const body = bodyOf(preview(WITH_GOAL).methodology);
        expect(await accepted(body)).toEqual(body);
        expect(body.goal).toBeDefined();
        expect(body.groupTitles).toBeDefined();
    });

    it('приём разбора с достигнутой целью: mainFailure null проходит как есть', async () => {
        const body = bodyOf(preview(WITH_GOAL, STEP_DONE_OUTCOME).methodology);
        expect(body.goal).toMatchObject({
            achieved: 'min',
            mainFailure: null,
        });
        expect(await accepted(body)).toEqual(body);
    });

    it('методика без goals и groupTitles (группы для раздельных запросов) — в итоге нет новых ключей', () => {
        const methodology = preview(PLAIN).methodology;
        expect(Object.keys(methodology ?? {})).toEqual(
            expect.not.arrayContaining(['goal', 'groupTitles']),
        );
        for (const item of methodology?.checkpoints ?? []) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['group', 'badge']),
            );
        }
    });
});
