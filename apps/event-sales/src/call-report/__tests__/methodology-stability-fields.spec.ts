import {
    parseMethodology,
    type Methodology,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { AgentMethodologyOutcomeDto } from '../../agent-gate/dto/agent-analysis-request/agent-methodology.dto';
import { buildMethodologyPreviewResult } from '../use-cases/methodology-preview.util';
import { GROUPED_CONFIG, GROUP_SEGMENTS } from './methodology-groups.fixture';

/**
 * Черновик групп с полями устойчивости (04.12.2026): нужды исключает
 * подмена демо, следующий шаг обязателен, когда клиент сказал, что хочет
 * работать с системой.
 */
const STABILITY_CONFIG = {
    ...GROUPED_CONFIG,
    checkpoints: GROUPED_CONFIG.checkpoints.map(checkpoint => {
        if (checkpoint.code === 'pres.needs') {
            return { ...checkpoint, excludedBy: ['pres.demo_swap'] };
        }
        if (checkpoint.code === 'pres.step') {
            return {
                ...checkpoint,
                applicable: { requiredWhenDone: ['pres.client_wants'] },
            };
        }
        return checkpoint;
    }),
};

const resolvedOf = (config: unknown): ResolvedMethodology => {
    const result = parseMethodology(config);
    if (!result.ok) throw new Error(result.errors.join('; '));
    const methodology: Methodology = result.value;
    return {
        methodology,
        scope: 'portal',
        source: 'table',
        versionTag: `${methodology.code}@${methodology.version}`,
    };
};

const item = (code: string, status: string, quote: string | null) => ({
    code,
    status,
    quote,
    startSec: null,
    endSec: null,
});

/** Ответ прохода: нужды и подмена демо — с цитатами, шаг — «не применимо». */
const PASS_OUTCOME = {
    result: {
        checkpoints: [
            item('pres.needs', 'done', 'Итак, вам важны практика и формы.'),
            item(
                'pres.client_wants',
                'done',
                'Да, мы хотим работать с вашей системой.',
            ),
            item(
                'pres.demo_swap',
                'done',
                'Я вам просто пришлю демо-доступ, посмотрите сами.',
            ),
            item('pres.price', 'done', null),
            item('pres.step', 'not_applicable', null),
        ],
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

const preview = (config: unknown) =>
    buildMethodologyPreviewResult(
        analysis(),
        'presentation',
        resolvedOf(config),
        PASS_OUTCOME,
        GROUP_SEGMENTS,
    ).methodology;

async function accepted(body: Record<string, unknown>): Promise<unknown> {
    const result: unknown = await createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype: AgentMethodologyOutcomeDto,
    });
    return JSON.parse(JSON.stringify(result));
}

const bodyOf = (value: unknown): Record<string, unknown> =>
    JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

describe('поля устойчивости: предпросмотр и приём разбора', () => {
    it('предпросмотр отдаёт исключённый и поставленный условием пункт', () => {
        const methodology = preview(STABILITY_CONFIG);
        const byCode = (code: string) =>
            methodology?.checkpoints.find(point => point.code === code);
        expect(byCode('pres.needs')).toMatchObject({
            status: 'missed',
            quote: null,
            excludedBy: 'pres.demo_swap',
        });
        expect(byCode('pres.step')).toMatchObject({
            status: 'missed',
            gated: true,
        });
    });

    it('приём разбора (whitelist глобального ValidationPipe) не срезает новые поля', async () => {
        const body = bodyOf(preview(STABILITY_CONFIG));
        const points = body.checkpoints as Record<string, unknown>[];
        // Сведённый ответ голосования: неустойчивый пункт и голоса.
        points[3] = {
            ...points[3],
            unstable: true,
            votes: { done: 1, missed: 1, not_applicable: 1 },
        };
        body.checkpointsUnstable = 1;
        expect(await accepted(body)).toEqual(body);
    });

    it('методика без полей устойчивости — в итоге нет новых ключей', () => {
        const methodology = preview(GROUPED_CONFIG);
        expect(Object.keys(methodology ?? {})).toEqual(
            expect.not.arrayContaining(['checkpointsUnstable']),
        );
        for (const point of methodology?.checkpoints ?? []) {
            expect(Object.keys(point)).toEqual(
                expect.not.arrayContaining([
                    'excludedBy',
                    'gated',
                    'unstable',
                    'votes',
                ]),
            );
        }
    });
});
