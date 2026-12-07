import { parseMethodology } from '../methodology.validator';

/** Пункт презентации и уточнения с заданными полями (сырой конфиг). */
const point = (
    code: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation', 'refine'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const BASE: Record<string, unknown>[] = [
    point('pres.decision'),
    point('pres.err.feedback', { kind: 'error' }),
    point('pres.err.cold', { kind: 'error', types: ['cold'] }),
    point('pres.err.refine', { kind: 'error', types: ['refine'] }),
    point('pres.agreed', { subject: 'client' }),
    point('pres.refine_only', { types: ['refine'] }),
    point('pres.rule', {
        evidence: 'fact',
        rule: [{ op: 'checkpoint_done', checkpoint: 'pres.agreed' }],
    }),
    point('pres.err.rule', {
        kind: 'error',
        evidence: 'fact',
        rule: [{ op: 'checkpoint_done', checkpoint: 'pres.agreed' }],
    }),
];

/** Конфиг, где первый пункт (pres.decision) получает поля `over`. */
const config = (
    over: Record<string, unknown>,
    target = 'pres.decision',
): Record<string, unknown> => ({
    code: 'stability-test',
    title: 'Устойчивость',
    version: '1.0.0',
    types: ['presentation', 'refine', 'cold'],
    checkpoints: BASE.map(item =>
        item.code === target ? { ...item, ...over } : item,
    ),
});

const errorsOf = (over: Record<string, unknown>, target?: string): string[] => {
    const result = parseMethodology(config(over, target));
    return result.ok ? [] : result.errors;
};

const P = 'checkpoints[0]';

describe('валидатор: excludedBy', () => {
    it('годный список — в конфиге без потерь; без поля — ключа нет', () => {
        const parsed = parseMethodology(
            config({ excludedBy: ['pres.err.feedback', 'pres.err.refine'] }),
        );
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.value.checkpoints[0].excludedBy).toEqual([
            'pres.err.feedback',
            'pres.err.refine',
        ]);
        expect(parsed.value.checkpoints[1]).not.toHaveProperty('excludedBy');
        expect(parsed.value.checkpoints[1]).not.toHaveProperty('applicable');
    });

    it('от 1 до 5 кодов', () => {
        expect(errorsOf({ excludedBy: [] })).toEqual([
            `${P}.excludedBy: нужен список кодов пунктов — от 1 до 5`,
        ]);
        expect(errorsOf({ excludedBy: 'pres.err.feedback' })).toEqual([
            `${P}.excludedBy: нужен список кодов пунктов — от 1 до 5`,
        ]);
        const six = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
        expect(errorsOf({ excludedBy: six })).toEqual([
            `${P}.excludedBy: нужен список кодов пунктов — от 1 до 5`,
        ]);
    });

    it('без повторов и не сам пункт', () => {
        expect(
            errorsOf({
                excludedBy: ['pres.err.feedback', 'pres.err.feedback'],
            }),
        ).toEqual([
            `${P}.excludedBy[1]: пункт «pres.err.feedback» повторяется`,
        ]);
        expect(errorsOf({ excludedBy: ['pres.decision'] })).toEqual([
            `${P}.excludedBy[0]: «pres.decision» — сам пункт, ссылаться на себя нельзя`,
        ]);
    });

    it('каждый код — существующий пункт-ошибка без правила', () => {
        expect(
            errorsOf({
                excludedBy: ['pres.none', 'pres.agreed', 'pres.err.rule'],
            }),
        ).toEqual([
            `${P}.excludedBy[0]: пункт «pres.none» не найден среди пунктов методики`,
            `${P}.excludedBy[1]: «pres.agreed» — не пункт-ошибка; исключает только ошибка (kind: error)`,
            `${P}.excludedBy[2]: «pres.err.rule» — пункт-правило; нужен пункт, который оценивает модель`,
        ]);
    });

    it('ошибка применима хотя бы к одному типу звонка пункта', () => {
        expect(errorsOf({ excludedBy: ['pres.err.cold'] })).toEqual([
            `${P}.excludedBy[0]: ошибка «pres.err.cold» не относится ни к одному типу звонка пункта`,
        ]);
        expect(errorsOf({ excludedBy: ['pres.err.refine'] })).toEqual([]);
    });

    it('у пункта-ошибки и пункта-правила поле запрещено', () => {
        expect(
            errorsOf({ excludedBy: ['pres.err.refine'] }, 'pres.err.feedback'),
        ).toEqual([
            'checkpoints[1].excludedBy: у пункта-ошибки поля нет — оно только у пункта-проверки, который оценивает модель',
        ]);
        expect(
            errorsOf({ excludedBy: ['pres.err.feedback'] }, 'pres.rule'),
        ).toEqual([
            'checkpoints[6].excludedBy: у пункта-правила поля нет — его статус считает код, а не модель',
        ]);
    });
});

describe('валидатор: applicable', () => {
    it('годные условия — в конфиге без потерь; один код в onlyWhenDone и requiredWhenDone — можно', () => {
        const applicable = {
            onlyWhenDone: ['pres.agreed'],
            notWhenDone: ['pres.err.feedback'],
            requiredWhenDone: ['pres.agreed'],
        };
        const parsed = parseMethodology(config({ applicable }));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.value.checkpoints[0].applicable).toEqual(applicable);
    });

    it('не объект или ни одного списка — ошибка', () => {
        expect(errorsOf({ applicable: ['pres.agreed'] })).toEqual([
            `${P}.applicable: нужен объект условий { onlyWhenDone, notWhenDone, requiredWhenDone }`,
        ]);
        expect(errorsOf({ applicable: {} })).toEqual([
            `${P}.applicable: нужен хотя бы один список — onlyWhenDone, notWhenDone или requiredWhenDone — или neverMissed`,
        ]);
    });

    it('strict и neverMissed: только true; strict — только со списком ворот', () => {
        const parsed = parseMethodology(
            config({
                applicable: { onlyWhenDone: ['pres.agreed'], strict: true },
            }),
        );
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.value.checkpoints[0].applicable).toEqual({
                onlyWhenDone: ['pres.agreed'],
                strict: true,
            });
        }
        expect(errorsOf({ applicable: { neverMissed: true } })).toEqual([]);
        expect(
            errorsOf({
                applicable: { requiredWhenDone: ['pres.agreed'], strict: true },
            }),
        ).toEqual([
            `${P}.applicable.strict: строгие ворота нужны только вместе с onlyWhenDone или notWhenDone`,
        ]);
        expect(
            errorsOf({
                applicable: { onlyWhenDone: ['pres.agreed'], strict: 'да' },
            }),
        ).toEqual([`${P}.applicable.strict: только true или без поля`]);
    });

    it('в каждом списке от 1 до 5 кодов без повторов', () => {
        expect(
            errorsOf({
                applicable: {
                    onlyWhenDone: [],
                    requiredWhenDone: ['pres.agreed', 'pres.agreed'],
                },
            }),
        ).toEqual([
            `${P}.applicable.onlyWhenDone: нужен список кодов пунктов — от 1 до 5`,
            `${P}.applicable.requiredWhenDone[1]: пункт «pres.agreed» повторяется`,
        ]);
    });

    it('код из notWhenDone не может стоять в onlyWhenDone или requiredWhenDone', () => {
        expect(
            errorsOf({
                applicable: {
                    requiredWhenDone: ['pres.agreed'],
                    notWhenDone: ['pres.agreed'],
                },
            }),
        ).toEqual([
            `${P}.applicable.notWhenDone[0]: «pres.agreed» уже стоит в onlyWhenDone или requiredWhenDone — ` +
                'один пункт не может и делать пункт неприменимым, и быть нужным сделанным',
        ]);
    });

    it('каждый код — существующий пункт без правила, не сам пункт', () => {
        expect(
            errorsOf({
                applicable: {
                    onlyWhenDone: ['pres.none', 'pres.decision'],
                    notWhenDone: ['pres.rule'],
                },
            }),
        ).toEqual([
            `${P}.applicable.onlyWhenDone[0]: пункт «pres.none» не найден среди пунктов методики`,
            `${P}.applicable.onlyWhenDone[1]: «pres.decision» — сам пункт, ссылаться на себя нельзя`,
            `${P}.applicable.notWhenDone[0]: «pres.rule» — пункт-правило; нужен пункт, который оценивает модель`,
        ]);
    });

    it('пункт условия применим ко всем типам звонка пункта', () => {
        expect(
            errorsOf({
                applicable: { requiredWhenDone: ['pres.refine_only'] },
            }),
        ).toEqual([
            `${P}.applicable.requiredWhenDone[0]: пункт «pres.refine_only» не относится к типу «presentation» — пункт условия должен относиться ко всем типам звонка пункта`,
        ]);
    });

    it('у пункта-ошибки и пункта-правила поле запрещено', () => {
        const applicable = { onlyWhenDone: ['pres.agreed'] };
        expect(errorsOf({ applicable }, 'pres.err.feedback')).toEqual([
            'checkpoints[1].applicable: у пункта-ошибки поля нет — оно только у пункта-проверки, который оценивает модель',
        ]);
        expect(errorsOf({ applicable }, 'pres.rule')).toEqual([
            'checkpoints[6].applicable: у пункта-правила поля нет — его статус считает код, а не модель',
        ]);
    });

    it('ошибки копятся все сразу — по обоим полям', () => {
        expect(
            errorsOf({
                excludedBy: ['pres.agreed'],
                applicable: { notWhenDone: ['pres.none'] },
            }),
        ).toHaveLength(2);
    });

    it('путь в ошибке — позиция пункта в исходном списке, даже когда негодный пункт пропущен', () => {
        const result = parseMethodology({
            ...config({}),
            checkpoints: [
                'не объект',
                ...BASE.map(item =>
                    item.code === 'pres.decision'
                        ? { ...item, excludedBy: ['pres.agreed'] }
                        : item,
                ),
            ],
        });
        expect(result.ok ? [] : result.errors).toEqual([
            'checkpoints[0]: пункт должен быть объектом',
            'checkpoints[1].excludedBy[0]: «pres.agreed» — не пункт-ошибка; исключает только ошибка (kind: error)',
        ]);
    });
});
