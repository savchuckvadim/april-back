import {
    buildAnalysisPreviewTexts,
    readAnalysisTexts,
} from '../use-cases/analysis-preview-texts.util';
import { buildAnalysisPreviewResult } from '../use-cases/analysis-preview.util';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    ACTIVE_BEFORE,
    EXPECTED_AFTER,
    FULL_AFTER,
} from './analysis-preview-texts.fixture';

/**
 * Тексты разбора в результате проверки: сборка набора текстов из разбора
 * (проверочного и действующего). Читаемое — как есть, коды — русскими
 * подписями, пустые части опущены, мусор не роняет сборку.
 */

describe('buildAnalysisPreviewTexts: полный разбор', () => {
    it('проверочный разбор: все тексты, коды — русскими подписями', () => {
        const texts = buildAnalysisPreviewTexts(FULL_AFTER, null);

        expect(texts?.after).toEqual(EXPECTED_AFTER);
    });

    it('в тексте нет служебных полей разбора: оценок, секунд, кодов пунктов', () => {
        const json = JSON.stringify(readAnalysisTexts(FULL_AFTER));

        for (const hidden of [
            'startSec',
            'endSec',
            'relevance',
            'mandatory',
            'pres.needs_first',
            'callback_dated',
            'disengaged',
            'not_applicable',
            'NEEDS',
        ]) {
            expect(json).not.toContain(hidden);
        }
    });

    it('действующий разбор лежит рядом: «до» и «после» одной формы', () => {
        const texts = buildAnalysisPreviewTexts(FULL_AFTER, ACTIVE_BEFORE);

        expect(texts?.after).toEqual(EXPECTED_AFTER);
        expect(texts?.before).toEqual({
            summary: 'Презентация прошла, клиент думает.',
            coachingPriority: 'Срочно на разбор',
            outcome: 'Отложено без даты',
            nextStep: { set: false },
            sections: [
                { title: 'Выявление потребностей', asWas: 'Что у вас?' },
            ],
        });
    });
});

describe('buildAnalysisPreviewTexts: неполный разбор', () => {
    it('без методики и без возражений этих частей в наборе нет', () => {
        const texts = readAnalysisTexts({
            summary: 'Короткий разговор.',
            objections: [],
            methodology: null,
            sections: [],
        });

        expect(texts).toEqual({ summary: 'Короткий разговор.' });
        expect(texts).not.toHaveProperty('methodology');
        expect(texts).not.toHaveProperty('objections');
        expect(texts).not.toHaveProperty('sections');
    });

    it('методика без пунктов или без названия: пустая методика опущена, без названия — только пункты', () => {
        expect(
            readAnalysisTexts({
                methodology: { title: 'Методика', checkpoints: [] },
            }),
        ).toEqual({});
        expect(
            readAnalysisTexts({
                methodology: {
                    checkpoints: [{ title: 'Пункт', status: 'done' }],
                },
            }).methodology,
        ).toEqual({ checkpoints: [{ title: 'Пункт', status: 'выполнен' }] });
    });

    it('спорный пункт — «спорно: причина», не «выполнен»; чужие причины отброшены', () => {
        expect(
            readAnalysisTexts({
                methodology: {
                    checkpoints: [
                        {
                            title: 'Выяснил бюджет',
                            status: 'done',
                            disputed: true,
                            disputeReasons: [
                                'quote_not_proving',
                                'wrong_speaker',
                                'чужая',
                            ],
                        },
                        { title: 'Без причин', status: 'done', disputed: true },
                    ],
                },
            }).methodology?.checkpoints.map(item => item.status),
        ).toEqual([
            'спорно: в цитате слова другой стороны; цитата не доказывает пункт',
            'спорно',
        ]);
    });

    it('правило от спорного пункта — «не оценено: зависит от спорного пункта», не «не применимо»', () => {
        expect(
            readAnalysisTexts({
                methodology: {
                    checkpoints: [
                        {
                            title: 'Бюджет до цены',
                            status: 'not_applicable',
                            dependsOnDisputed: true,
                        },
                        { title: 'Демо', status: 'not_applicable' },
                    ],
                },
            }).methodology?.checkpoints.map(item => item.status),
        ).toEqual(['не оценено: зависит от спорного пункта', 'не применимо']);
    });

    it('действующего разбора нет — текстов «до» нет', () => {
        for (const before of [null, undefined, 'строка', 42, [], {}]) {
            const texts = buildAnalysisPreviewTexts(FULL_AFTER, before);

            expect(texts?.after).toEqual(EXPECTED_AFTER);
            expect(texts).not.toHaveProperty('before');
        }
    });

    it('у проверочного разбора текстов нет, а у действующего есть — «после» пусто, «до» на месте', () => {
        const texts = buildAnalysisPreviewTexts({}, ACTIVE_BEFORE);

        expect(texts?.after).toEqual({});
        expect(texts?.before?.summary).toBe(
            'Презентация прошла, клиент думает.',
        );
    });

    it('ни там, ни там читаемых текстов нет — блока нет', () => {
        expect(buildAnalysisPreviewTexts({}, null)).toBeUndefined();
        expect(buildAnalysisPreviewTexts(null, undefined)).toBeUndefined();
    });
});

describe('buildAnalysisPreviewTexts: «мусорный» разбор', () => {
    const GARBAGE = {
        summary: 42,
        scoreExplanation: ['не', 'строка'],
        employeeRecommendations: { text: 'x' },
        recommendations: 'одной строкой',
        speechAnalysis: '   ',
        coachingPriority: 'очень срочно',
        outcome: 7,
        nextStep: { set: 'да', description: 'шаг без признака' },
        sections: [
            null,
            'раздел',
            { section: 'НЕТ_ТАКОГО', analysis: 'раздел без названия' },
            { section: 'NEEDS', analysis: 5, alternatives: 'нет', quote: {} },
        ],
        objections: [
            null,
            { objection: 5 },
            { objection: '  ' },
            { objection: 'Дорого', handled: 'нет', outcome: 'неизвестно' },
        ],
        methodology: {
            title: 12,
            checkpoints: [
                null,
                { title: 'Пункт без статуса' },
                { title: 'Пункт с чужим статусом', status: 'maybe' },
                { title: 5, status: 'done' },
            ],
        },
        dealProgress: { score: 'три', before: 1, after: null },
    };

    it('не бросает исключений на любой форме разбора', () => {
        for (const value of [
            GARBAGE,
            null,
            undefined,
            'текст',
            42,
            [],
            [GARBAGE],
            { sections: { section: 'NEEDS' } },
            { objections: 'нет', methodology: [], nextStep: [] },
        ]) {
            expect(() =>
                buildAnalysisPreviewTexts(value, GARBAGE),
            ).not.toThrow();
        }
    });

    it('поля не тех типов считаются отсутствующими, пустые части опущены', () => {
        expect(readAnalysisTexts(GARBAGE)).toEqual({
            objections: [{ objection: 'Дорого' }],
        });
    });

    it('чужие коды (исход, приоритет, статус пункта, раздел) наружу не попадают', () => {
        const texts = readAnalysisTexts({
            coachingPriority: 'очень срочно',
            outcome: 'mystery',
            sections: [{ section: 'MYSTERY', analysis: 'текст' }],
            objections: [{ objection: 'Дорого', outcome: 'mystery' }],
        });

        expect(texts).toEqual({ objections: [{ objection: 'Дорого' }] });
    });

    it('служебные имена в качестве кода не принимаются за подпись', () => {
        const texts = readAnalysisTexts({
            objections: [
                {
                    objection: 'Дорого',
                    outcome: 'constructor',
                    reaction: 'toString',
                },
            ],
        });

        expect(texts.objections).toEqual([{ objection: 'Дорого' }]);
    });
});

describe('buildAnalysisPreviewResult: блок текстов в итоге проверки', () => {
    const base = {
        before: ACTIVE_BEFORE,
        callType: 'presentation',
        durationSec: 1260,
        promptVersion: 'focus-v3.6-2026-11-26',
    };

    it('итог несёт тексты «после» и «до»', () => {
        const result = buildAnalysisPreviewResult({
            ...base,
            dto: FULL_AFTER as unknown as AgentCallAnalysisDto,
        });

        expect(result.texts?.after).toEqual(EXPECTED_AFTER);
        expect(result.texts?.before?.outcome).toBe('Отложено без даты');
    });

    it('читаемых текстов нет — поля texts в итоге нет, остальное как раньше', () => {
        const result = buildAnalysisPreviewResult({
            ...base,
            before: null,
            dto: { score: 7 } as unknown as AgentCallAnalysisDto,
        });

        expect(result).not.toHaveProperty('texts');
        expect(result.scoreAfter).toBe(7);
    });
});
