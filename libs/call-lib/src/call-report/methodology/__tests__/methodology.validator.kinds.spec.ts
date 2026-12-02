import { parseMethodology } from '../methodology.validator';
import { POLYANSKY_METHODOLOGY } from '../polyansky.methodology';
import { METHODOLOGY_GROUPS_MAX } from '../methodology.types';

/** Пункт презентации с заданными полями. */
const point = (
    code: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const config = (
    checkpoints: Record<string, unknown>[],
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code: 'new-client',
    title: 'Новый клиент',
    version: '1.0.0',
    types: ['presentation', 'refine'],
    checkpoints,
    ...over,
});

const errorsOf = (input: unknown): string[] => {
    const result = parseMethodology(input);
    return result.ok ? [] : result.errors;
};

/**
 * Новые необязательные поля конфига (01.12.2026): вид пункта, чьи слова,
 * группа и режим прохода — проверка значений, путь до поля в ошибке,
 * предел групп; старые конфиги разбираются как раньше.
 */
describe('parseMethodology: вид пункта, слова клиента, группы, режим прохода', () => {
    it('новые поля разбираются и сохраняются в конфиге', () => {
        const result = parseMethodology(
            config(
                [
                    point('pres.demo_swap', {
                        kind: 'error',
                        group: 'demo',
                    }),
                    point('pres.client_wants', {
                        subject: 'client',
                        group: ' needs ',
                    }),
                    point('pres.needs', { kind: 'check', subject: 'manager' }),
                ],
                { passMode: 'groups' },
            ),
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.passMode).toBe('groups');
        expect(result.value.checkpoints).toEqual([
            expect.objectContaining({ kind: 'error', group: 'demo' }),
            expect.objectContaining({ subject: 'client', group: 'needs' }),
            expect.objectContaining({ kind: 'check', subject: 'manager' }),
        ]);
        expect(result.value.checkpoints[0].subject).toBeUndefined();
        expect(result.value.checkpoints[2].group).toBeUndefined();
    });

    it('пусто или null — поле не задано; старый конфиг — без новых ключей', () => {
        const result = parseMethodology(
            config([
                point('pres.a', { kind: null, subject: null, group: '  ' }),
                point('pres.b'),
            ]),
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect('passMode' in result.value).toBe(false);
        for (const item of result.value.checkpoints) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['kind', 'subject', 'group']),
            );
        }
    });

    it('встроенная методика Полянского — без новых полей', () => {
        expect('passMode' in POLYANSKY_METHODOLOGY).toBe(false);
        for (const item of POLYANSKY_METHODOLOGY.checkpoints) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['kind', 'subject', 'group']),
            );
        }
    });

    it('чужие значения — ошибки по-русски с путём до поля, все сразу', () => {
        const errors = errorsOf(
            config(
                [
                    point('pres.a', { kind: 'prohibition' }),
                    point('pres.b', { subject: 'boss' }),
                    point('pres.c', { group: 'Демо блок' }),
                    point('pres.d', { group: 'spirals' }),
                    point('pres.e', { kind: 1, group: 7 }),
                ],
                { passMode: 'parallel' },
            ),
        );
        expect(errors).toEqual([
            'checkpoints[0].kind: check (проверка: менеджер сделал) или error (ошибка: менеджер допустил)',
            'checkpoints[1].subject: manager (подтверждают слова менеджера) или client (слова клиента)',
            'checkpoints[2].group: код группы — латиница, цифры, точка, подчёркивание, дефис',
            'checkpoints[3].group: код «spirals» занят запросом спиралей — выберите другой',
            'checkpoints[4].kind: check (проверка: менеджер сделал) или error (ошибка: менеджер допустил)',
            'checkpoints[4].group: код группы — латиница, цифры, точка, подчёркивание, дефис',
            'passMode: single (все пункты одним запросом) или groups (запрос на каждую группу пунктов)',
        ]);
    });

    it(`режим групп: не больше ${METHODOLOGY_GROUPS_MAX} групп на тип звонка (без пунктов с правилом)`, () => {
        const groups = (count: number): Record<string, unknown>[] =>
            Array.from({ length: count }, (_, index) =>
                point(`pres.p${index}`, { group: `g${index}` }),
            );
        expect(
            errorsOf(
                config(groups(METHODOLOGY_GROUPS_MAX), { passMode: 'groups' }),
            ),
        ).toEqual([]);

        const over = groups(METHODOLOGY_GROUPS_MAX + 1);
        expect(errorsOf(config(over, { passMode: 'groups' }))).toEqual([
            `checkpoints: у типа «presentation» групп пунктов ${METHODOLOGY_GROUPS_MAX + 1} — в режиме групп не больше ${METHODOLOGY_GROUPS_MAX} запросов на звонок`,
        ]);
        // Режим одного запроса — групп сколько угодно: они не действуют.
        expect(errorsOf(config(over))).toEqual([]);
        // Пункт с правилом кода у модели не спрашивается — в предел не входит.
        const withRule = [
            ...groups(METHODOLOGY_GROUPS_MAX),
            point('pres.rule', {
                group: 'rule-only',
                rule: [{ op: 'is', field: 'nextStepSet', value: true }],
            }),
        ];
        expect(errorsOf(config(withRule, { passMode: 'groups' }))).toEqual([]);
        // Пункты без группы — своя группа default.
        expect(
            errorsOf(
                config([...groups(METHODOLOGY_GROUPS_MAX), point('pres.x')], {
                    passMode: 'groups',
                }),
            ),
        ).toHaveLength(1);
    });
});
