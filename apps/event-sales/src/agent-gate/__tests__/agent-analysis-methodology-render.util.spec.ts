import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import {
    renderCapsComment,
    renderMethodologyCheckpointComments,
    renderMethodologyCheckpointsComment,
} from '../services/agent-analysis-methodology-render.util';

const dto = (over: Partial<AgentCallAnalysisDto> = {}): AgentCallAnalysisDto =>
    ({
        summary: 'итог',
        needsFound: true,
        presentationDone: true,
        callType: 'presentation',
        ...over,
    }) as AgentCallAnalysisDto;

/**
 * Записи таймлайна по методике: пункты со статусами, цитатами и таймкодами,
 * спирали, ограничители только срезавшие оценку; без методики и без срезов —
 * записей нет.
 */
describe('agent-analysis-methodology-render.util', () => {
    it('пункты: заголовок с долей, ✓ с цитатой и таймкодом, ✗ пропущено, – не применимо, спирали', () => {
        const comment = renderMethodologyCheckpointsComment(
            dto({
                methodology: {
                    code: 'polyansky',
                    version: '1.0.0',
                    title: 'Полянский',
                    checkpointsDone: 1,
                    checkpointsTotal: 2,
                    spirals: [
                        {
                            need: 'а',
                            feature: 'б',
                            link: 'в',
                            benefit: 'г',
                            question: 'д',
                            clientAnswer: null,
                            full: true,
                        },
                        {
                            need: null,
                            feature: 'б',
                            link: null,
                            benefit: null,
                            question: null,
                            clientAnswer: null,
                            full: false,
                        },
                    ],
                    spiralsFull: 1,
                    spiralsMinFull: 3,
                    checkpoints: [
                        {
                            code: 'pres.needs_confirmed',
                            title: 'Резюмировал потребности вслух',
                            status: 'done',
                            mandatory: true,
                            source: 'model',
                            quote: 'Итак, вам важно…',
                            startSec: 125,
                            endSec: 131,
                        },
                        {
                            code: 'pres.summary_by_needs',
                            title: 'Резюмировал показ через потребности',
                            status: 'missed',
                            mandatory: true,
                            source: 'model',
                            quote: null,
                            startSec: null,
                            endSec: null,
                        },
                        {
                            code: 'pres.kit_12m',
                            title: 'Предложил лицензию на 12 месяцев',
                            status: 'not_applicable',
                            mandatory: false,
                            source: 'model',
                            quote: null,
                            startSec: null,
                            endSec: null,
                        },
                    ],
                },
            }),
        );
        expect(comment).toContain(
            '📋 [b]Методика Полянского: пунктов выполнено 1 из 2[/b]',
        );
        expect(comment).toContain(
            '✓ Резюмировал потребности вслух — «Итак, вам важно…» (02:05)',
        );
        expect(comment).toContain(
            '✗ Резюмировал показ через потребности — пропущено',
        );
        expect(comment).toContain(
            '– Предложил лицензию на 12 месяцев (по желанию) — не применимо к этому разговору',
        );
        expect(comment).toContain('полных 1 из 2');
        expect(comment).not.toMatch(/pres\./);
    });

    it('ограничители: только срезавшие оценку, с названием раздела, до → после и потолком', () => {
        const comment = renderCapsComment(
            dto({
                capsTriggered: [
                    {
                        code: 'core.presentation_without_needs',
                        title: 'презентация без выявленных потребностей',
                        target: 'PRESENTATION',
                        max: 6,
                        before: 9,
                        after: 6,
                        applied: true,
                    },
                    {
                        code: 'cold.no_diagnostics',
                        title: 'холодный: не провёл диагностику',
                        target: 'total',
                        max: 7,
                        before: 8,
                        after: 7,
                        applied: true,
                    },
                    {
                        code: 'core.info_promise_without_date',
                        title: 'финал без даты',
                        target: 'CLOSING',
                        max: 5,
                        before: 4,
                        after: 4,
                        applied: false,
                    },
                ],
            }),
        );
        expect(comment).toContain('⛔ [b]Оценка ограничена[/b]');
        expect(comment).toContain(
            '• презентация без выявленных потребностей: Презентация под потребности 9 → 6 (потолок 6)',
        );
        expect(comment).toContain(
            '• холодный: не провёл диагностику: Итоговая оценка 8 → 7 (потолок 7)',
        );
        expect(comment).not.toContain('финал без даты');
    });

    it('без методики и без срезов — записей нет; порядок: пункты, затем ограничители', () => {
        expect(renderMethodologyCheckpointComments(dto())).toEqual([]);
        expect(renderCapsComment(dto({ capsTriggered: [] }))).toBeNull();
        const both = renderMethodologyCheckpointComments(
            dto({
                methodology: {
                    code: 'polyansky',
                    version: '1.0.0',
                    title: 'Полянский',
                    checkpointsDone: 0,
                    checkpointsTotal: 1,
                    spirals: null,
                    spiralsFull: null,
                    spiralsMinFull: null,
                    checkpoints: [
                        {
                            code: 'cold.no_price',
                            title: 'Не обсуждал стоимость до презентации',
                            status: 'missed',
                            mandatory: true,
                            source: 'model',
                            quote: 'сколько стоит — тысяч сорок',
                            startSec: 60,
                            endSec: 65,
                        },
                    ],
                },
                capsTriggered: [
                    {
                        code: 'cold.price_before_presentation',
                        title: 'холодный: обсуждал стоимость до показа',
                        target: 'PRICE',
                        max: 6,
                        before: 8,
                        after: 6,
                        applied: true,
                    },
                ],
            }),
        );
        expect(both).toHaveLength(2);
        expect(both[0]).toContain('📋');
        expect(both[0]).toContain(
            '✗ Не обсуждал стоимость до презентации — «сколько стоит — тысяч сорок» (01:00)',
        );
        expect(both[0]).not.toContain('Спирали');
        expect(both[1]).toContain('⛔');
    });

    it('своя методика портала — в кавычках, без «Методика «Методика …»»', () => {
        const outcome = (title: string) =>
            dto({
                methodology: {
                    code: 'voronezh',
                    version: '1.0.0',
                    title,
                    checkpointsDone: 0,
                    checkpointsTotal: 0,
                    spirals: null,
                    spiralsFull: null,
                    spiralsMinFull: null,
                    checkpoints: [
                        {
                            code: 'cold.no_price',
                            title: 'Не обсуждал стоимость до презентации',
                            status: 'not_applicable',
                            mandatory: true,
                            source: 'model',
                            quote: null,
                            startSec: null,
                            endSec: null,
                        },
                    ],
                },
            });
        expect(
            renderMethodologyCheckpointsComment(outcome('Воронеж')),
        ).toContain('📋 [b]Методика «Воронеж»: пунктов выполнено 0 из 0[/b]');
        expect(
            renderMethodologyCheckpointsComment(outcome('Методика Воронежа')),
        ).toContain('📋 [b]Методика Воронежа: пунктов выполнено 0 из 0[/b]');
    });
});

/**
 * Пункты-ошибки в ленте (01.12.2026): «выполнен» у ошибки — ошибка была
 * (✗ с цитатой), «пропущен» — ошибки не было (✓); в заголовке — счётчик
 * ошибок, только когда он есть.
 */
describe('agent-analysis-methodology-render.util: пункты-ошибки', () => {
    const point = (
        code: string,
        status: 'done' | 'missed' | 'not_applicable',
        quote: string | null,
    ) => ({
        code,
        title: `Пункт ${code}`,
        status,
        mandatory: true,
        source: 'model' as const,
        quote,
        startSec: quote ? 61 : null,
        endSec: quote ? 64 : null,
        kind: 'error' as const,
    });

    it('ошибка была — ✗ с цитатой, не было — ✓ «ошибки нет», счётчик ошибок в заголовке', () => {
        const comment = renderMethodologyCheckpointsComment(
            dto({
                methodology: {
                    code: 'new-client',
                    version: '1.0.0',
                    title: 'Новый клиент',
                    checkpointsDone: 0,
                    checkpointsTotal: 0,
                    errorsFound: 1,
                    errorsChecked: 2,
                    spirals: null,
                    spiralsFull: null,
                    spiralsMinFull: null,
                    checkpoints: [
                        point('demo', 'done', 'Пришлю демо-доступ'),
                        point('price', 'missed', null),
                        point('slang', 'done', null),
                    ],
                },
            }),
        );

        expect(comment).toContain(
            'пунктов выполнено 0 из 0, ошибок допущено 1 из 2[/b]',
        );
        expect(comment).toContain(
            '✗ Пункт demo — ошибка допущена — «Пришлю демо-доступ» (01:01)',
        );
        expect(comment).toContain('✓ Пункт price — ошибки нет');
        expect(comment).toContain('✗ Пункт slang — ошибка допущена');
    });

    it('ошибки не было, но цитата есть — всё равно «ошибки нет», без цитаты рядом с названием ошибки', () => {
        const comment = renderMethodologyCheckpointsComment(
            dto({
                methodology: {
                    code: 'new-client',
                    version: '1.0.0',
                    title: 'Новый клиент',
                    checkpointsDone: 0,
                    checkpointsTotal: 0,
                    errorsFound: 0,
                    errorsChecked: 1,
                    spirals: null,
                    spiralsFull: null,
                    spiralsMinFull: null,
                    checkpoints: [
                        point('demo', 'missed', 'Давайте посмотрим вместе'),
                    ],
                },
            }),
        );

        expect(comment).toContain('✓ Пункт demo — ошибки нет');
        expect(comment).not.toContain('Давайте посмотрим вместе');
    });

    it('пункт непроверенной группы — «не проверено из-за сбоя», не «не применимо»', () => {
        const comment = renderMethodologyCheckpointsComment(
            dto({
                methodology: {
                    code: 'new-client',
                    version: '1.0.0',
                    title: 'Новый клиент',
                    checkpointsDone: 0,
                    checkpointsTotal: 0,
                    groupsUnchecked: ['demo'],
                    spirals: null,
                    spiralsFull: null,
                    spiralsMinFull: null,
                    checkpoints: [
                        {
                            ...point('demo', 'not_applicable', null),
                            unchecked: true as const,
                        },
                    ],
                },
            }),
        );

        expect(comment).toContain('– Пункт demo — не проверено из-за сбоя');
        expect(comment).not.toContain('не применимо к этому разговору');
    });
});

/**
 * Спорные пункты в ленте (проверка вердиктов, 02.12.2026): вместо ✓/✗ —
 * «спорно: причина», в заголовке — сколько спорных; без спорных всё прежнее.
 */
describe('agent-analysis-methodology-render.util: спорные пункты', () => {
    const point = (
        code: string,
        over: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
        code,
        title: `Пункт ${code}`,
        status: 'done',
        mandatory: true,
        source: 'model',
        quote: `цитата ${code}`,
        startSec: 61,
        endSec: 64,
        ...over,
    });
    const outcome = (
        checkpoints: Record<string, unknown>[],
        over: Record<string, unknown> = {},
    ) =>
        dto({
            methodology: {
                code: 'verify',
                version: '1.0.0',
                title: 'Проверка',
                checkpointsDone: 1,
                checkpointsTotal: 3,
                spirals: null,
                spiralsFull: null,
                spiralsMinFull: null,
                checkpoints,
                ...over,
            },
        } as unknown as Partial<AgentCallAnalysisDto>);

    it('спорный пункт — «спорно: причины» вместо ✓, с цитатой; ошибка тоже не «✗ допущена»; заголовок со счётчиком', () => {
        const comment = renderMethodologyCheckpointsComment(
            outcome(
                [
                    point('needs'),
                    point('budget', {
                        disputed: true,
                        disputeReasons: ['wrong_speaker', 'quote_not_proving'],
                    }),
                    point('demo', {
                        kind: 'error',
                        disputed: true,
                        disputeReasons: ['quote_not_found'],
                    }),
                ],
                { checkpointsDisputed: 2, errorsFound: 0, errorsChecked: 1 },
            ),
        );

        expect(comment).toContain(
            'пунктов выполнено 1 из 3, ошибок допущено 0 из 1, спорных 2[/b]',
        );
        expect(comment).toContain('✓ Пункт needs — «цитата needs» (01:01)');
        expect(comment).toContain(
            'спорно: в цитате слова другой стороны; цитата не доказывает пункт — Пункт budget — «цитата budget» (01:01)',
        );
        expect(comment).toContain(
            'спорно: цитата не найдена в разговоре — Пункт demo — «цитата demo» (01:01)',
        );
        expect(comment).not.toContain('✓ Пункт budget');
        expect(comment).not.toContain('ошибка допущена');
    });

    it('без спорных — заголовок и строки прежние', () => {
        const comment = renderMethodologyCheckpointsComment(
            outcome([point('needs')]),
        );
        expect(comment).toContain('пунктов выполнено 1 из 3[/b]');
        expect(comment).not.toContain('спорн');
    });

    it('правило от спорного пункта — «не оценено: зависит от спорного пункта», не «не применимо»', () => {
        const comment = renderMethodologyCheckpointsComment(
            outcome(
                [
                    point('budget', {
                        disputed: true,
                        disputeReasons: ['wrong_speaker'],
                    }),
                    point('budget_rule', {
                        status: 'not_applicable',
                        source: 'rule',
                        quote: null,
                        startSec: null,
                        endSec: null,
                        dependsOnDisputed: true,
                    }),
                ],
                { checkpointsDisputed: 1 },
            ),
        );

        expect(comment).toContain(
            '– Пункт budget_rule — не оценено: зависит от спорного пункта',
        );
        expect(comment).not.toContain(
            'Пункт budget_rule — не применимо к этому разговору',
        );
    });
});
