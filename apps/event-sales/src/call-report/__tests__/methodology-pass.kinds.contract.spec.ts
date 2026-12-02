import type { Methodology } from '@lib/call-lib';
import {
    buildMethodologyPassPrompt,
    buildMethodologyPassSchema,
    modelCheckpointsFor,
} from '../contracts/methodology-pass.contract';
import {
    CLIENT_CHECKPOINT_MARKER,
    CLIENT_CHECKPOINTS_RULES,
    ERROR_CHECKPOINT_MARKER,
    ERROR_CHECKPOINTS_RULES,
    GROUP_NO_CHECKPOINTS_LINE,
    GROUP_SPIRALS_ELSEWHERE_LINE,
} from '../contracts/methodology-pass-markers.contract';
import { buildMethodologyGroupRequests } from '../contracts/methodology-pass-groups.contract';
import { groupedMethodology } from './methodology-groups.fixture';

/** Сколько раз подстрока встречается в тексте. */
const count = (text: string, part: string): number =>
    text.split(part).length - 1;

/** Тот же черновик без новых полей: проверки, слова менеджера, один запрос. */
const withoutNewFields = (methodology: Methodology): Methodology => {
    const copy: Methodology = {
        ...methodology,
        checkpoints: methodology.checkpoints.map(item => {
            const checkpoint = { ...item };
            delete checkpoint.kind;
            delete checkpoint.subject;
            delete checkpoint.group;
            return checkpoint;
        }),
    };
    delete copy.passMode;
    return copy;
};

/**
 * Пометки пунктов-ошибок и пунктов о словах клиента (01.12.2026) и
 * задание запросов режима групп: всё новое — только там, где задано.
 */
describe('methodology-pass.contract: вид пункта, слова клиента, группы', () => {
    it('пункт-ошибка и пункт о клиенте — со своими пометками, пояснения по одному разу', () => {
        const prompt = buildMethodologyPassPrompt(
            groupedMethodology(),
            'presentation',
        );

        expect(prompt).toContain(
            `- pres.demo_swap — Подменил совместный просмотр демо-доступом [нужна дословная цитата] ${ERROR_CHECKPOINT_MARKER}`,
        );
        expect(prompt).toContain(
            `- pres.client_wants — Клиент сказал, что хочет работать с системой [нужна дословная цитата] ${CLIENT_CHECKPOINT_MARKER}`,
        );
        // Обычный пункт — без новых пометок.
        expect(prompt).toContain(
            '- pres.needs — Резюмировал потребности вслух [нужна дословная цитата]\n',
        );
        expect(count(prompt, ERROR_CHECKPOINT_MARKER)).toBe(1);
        expect(count(prompt, CLIENT_CHECKPOINT_MARKER)).toBe(1);
        expect(count(prompt, ERROR_CHECKPOINTS_RULES)).toBe(1);
        expect(count(prompt, CLIENT_CHECKPOINTS_RULES)).toBe(1);
        // Пояснения — после статусов, до спиралей.
        expect(prompt.indexOf(ERROR_CHECKPOINTS_RULES)).toBeGreaterThan(
            prompt.indexOf('СТАТУСЫ'),
        );
        expect(prompt.indexOf(CLIENT_CHECKPOINTS_RULES)).toBeLessThan(
            prompt.indexOf('СПИРАЛИ ПРЕЗЕНТАЦИИ'),
        );
    });

    it('пояснения ошибки и слов клиента однозначны: done у ошибки — ошибка была, слова менеджера не считаются', () => {
        expect(ERROR_CHECKPOINTS_RULES).toContain(
            'done — ошибка БЫЛА; обязательна цитата',
        );
        expect(ERROR_CHECKPOINTS_RULES).toContain('missed — ошибки не было');
        expect(ERROR_CHECKPOINTS_RULES).toContain(
            'not_applicable — ситуация, где её можно допустить, не возникла',
        );
        expect(CLIENT_CHECKPOINTS_RULES).toContain('реплика КЛИЕНТА');
        // Пояснение прямо заменяет «цитату менеджера» из блока статусов —
        // задание не противоречит пометке пункта (правка ревью 02.12.2026).
        expect(CLIENT_CHECKPOINTS_RULES).toContain(
            '«обязательна цитата менеджера» из статусов заменяется',
        );
        const prompt = buildMethodologyPassPrompt(
            groupedMethodology(),
            'presentation',
        );
        expect(prompt).toContain('обязательна цитата менеджера');
        expect(prompt).toContain(CLIENT_CHECKPOINTS_RULES);
        expect(CLIENT_CHECKPOINTS_RULES).toContain(
            'доказательством не считаются',
        );
        expect(CLIENT_CHECKPOINT_MARKER).toContain(
            'слова менеджера не считаются',
        );
    });

    it('без пунктов-ошибок нет и пояснения ошибки; без пунктов о клиенте — пояснения о клиенте', () => {
        const methodology = groupedMethodology();
        const onlyClient: Methodology = {
            ...methodology,
            checkpoints: methodology.checkpoints.filter(
                item => item.kind !== 'error',
            ),
        };
        const prompt = buildMethodologyPassPrompt(onlyClient, 'presentation');
        expect(prompt).not.toContain(ERROR_CHECKPOINTS_RULES);
        expect(prompt).not.toContain(ERROR_CHECKPOINT_MARKER);
        expect(prompt).toContain(CLIENT_CHECKPOINTS_RULES);

        const plain = buildMethodologyPassPrompt(
            withoutNewFields(methodology),
            'presentation',
        );
        expect(plain).not.toContain('ОШИБКА');
        expect(plain).not.toContain('СЛОВА КЛИЕНТА');
    });

    it('пункт-ошибка — всегда «нужна дословная цитата», без противоречия с «цитата по возможности» (K7)', () => {
        const methodology = groupedMethodology();
        const factError: Methodology = {
            ...methodology,
            checkpoints: methodology.checkpoints.map(item =>
                item.code === 'pres.demo_swap'
                    ? { ...item, evidence: 'fact' as const }
                    : item,
            ),
        };
        const prompt = buildMethodologyPassPrompt(factError, 'presentation');
        expect(prompt).toContain(
            `- pres.demo_swap — Подменил совместный просмотр демо-доступом [нужна дословная цитата] ${ERROR_CHECKPOINT_MARKER}`,
        );
        // Обычный пункт-факт — по-прежнему «цитата по возможности».
        expect(prompt).toContain(
            '- pres.price — Назвал цену после показа [факт разговора, цитата по возможности]',
        );
    });

    it('явные значения по умолчанию (check, manager, группа в режиме single) — задание то же, что без полей', () => {
        const base = withoutNewFields(groupedMethodology());
        const explicit: Methodology = {
            ...base,
            passMode: 'single',
            checkpoints: base.checkpoints.map(item => ({
                ...item,
                kind: 'check',
                subject: 'manager',
                group: 'any',
            })),
        };
        expect(buildMethodologyPassPrompt(explicit, 'presentation')).toBe(
            buildMethodologyPassPrompt(base, 'presentation'),
        );
        expect(buildMethodologyPassSchema(explicit, 'presentation')).toEqual(
            buildMethodologyPassSchema(base, 'presentation'),
        );
    });

    it('режим групп: запрос на группу в порядке конфига и запрос спиралей; общие правила одни и те же', () => {
        const methodology = groupedMethodology();
        const requests = buildMethodologyGroupRequests(
            methodology,
            'presentation',
        );

        expect(requests.map(item => [item.group, item.codes])).toEqual([
            ['needs', ['pres.needs', 'pres.client_wants']],
            ['demo', ['pres.demo_swap', 'pres.step']],
            ['default', ['pres.price']],
            ['spirals', []],
        ]);
        // Пункт с правилом кода у модели не спрашивается ни в одной группе.
        expect(requests.flatMap(item => item.codes)).not.toContain(
            'pres.step_rule',
        );
        // Всё до списка пунктов — одинаково у всех запросов.
        const heads = requests.map(
            item => item.prompt.split('ПУНКТЫ ДЛЯ ПРОВЕРКИ')[0],
        );
        expect(new Set(heads.slice(0, 3)).size).toBe(1);
        expect(requests[3].prompt.startsWith(heads[0].trimEnd())).toBe(true);
    });

    it('режим групп: в группе только её пункты и пояснения; спирали — отдельным запросом', () => {
        const [needs, demo, , spirals] = buildMethodologyGroupRequests(
            groupedMethodology(),
            'presentation',
        );

        expect(needs.prompt).toContain('pres.client_wants');
        expect(needs.prompt).not.toContain('pres.demo_swap');
        expect(needs.prompt).toContain(CLIENT_CHECKPOINTS_RULES);
        expect(needs.prompt).not.toContain(ERROR_CHECKPOINTS_RULES);
        expect(needs.prompt).toContain(GROUP_SPIRALS_ELSEWHERE_LINE);
        expect(needs.prompt).not.toContain('СПИРАЛИ ПРЕЗЕНТАЦИИ');

        expect(demo.prompt).toContain(ERROR_CHECKPOINTS_RULES);
        expect(demo.prompt).not.toContain(CLIENT_CHECKPOINTS_RULES);
        expect(
            (
                demo.schema as {
                    properties: { spirals: { type: unknown } };
                }
            ).properties.spirals.type,
        ).toBe('null');

        expect(spirals.prompt).toContain(GROUP_NO_CHECKPOINTS_LINE);
        expect(spirals.prompt).toContain('СПИРАЛИ ПРЕЗЕНТАЦИИ');
        const code = (
            spirals.schema as {
                properties: {
                    checkpoints: {
                        items: { properties: { code: unknown } };
                    };
                };
            }
        ).properties.checkpoints.items.properties.code;
        // Пустого enum в схеме нет — пунктов в запросе спиралей нет.
        expect(code).toEqual({ type: 'string' });
    });

    it('режим групп без спиралей у типа — строка о спиралях прежняя, запроса спиралей нет', () => {
        const methodology: Methodology = {
            ...groupedMethodology(),
            spirals: { enabled: false, minFull: 0, types: [] },
        };
        const requests = buildMethodologyGroupRequests(
            methodology,
            'presentation',
        );
        expect(requests.map(item => item.group)).toEqual([
            'needs',
            'demo',
            'default',
        ]);
        expect(requests[0].prompt).toContain(
            'spirals — верни null: для этого типа звонка спирали не считаются.',
        );
        expect(buildMethodologyGroupRequests(methodology, 'cold')).toEqual([]);
        expect(modelCheckpointsFor(methodology, 'cold')).toEqual([]);
    });
});
