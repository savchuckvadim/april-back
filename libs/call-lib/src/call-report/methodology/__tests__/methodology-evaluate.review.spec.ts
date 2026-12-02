import { CORE_CAPS } from '../core-caps.const';
import { statusUnderConnectionLost } from '../methodology-connection-lost';
import { evaluateMethodology } from '../methodology-evaluate';
import type {
    MethodologyAnalysisView,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';

const checkpoint = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: code,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

/**
 * Методика для правок ревью: ошибка о конце разговора (модельная и по
 * правилу), проверка о конце разговора, обычная ошибка с ограничителем,
 * пункты двух групп.
 */
const METHODOLOGY: Methodology = {
    code: 'review',
    title: 'Правки ревью',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    checkpoints: [
        checkpoint('end.rude', { kind: 'error', ending: true, group: 'end' }),
        checkpoint('end.summary', { ending: true, group: 'end' }),
        checkpoint('pres.demo_swap', { kind: 'error', group: 'demo' }),
        checkpoint('pres.needs', { group: 'needs' }),
        checkpoint('end.no_step', {
            kind: 'error',
            evidence: 'fact',
            rule: [{ op: 'is', field: 'nextStepSet', value: false }],
        }),
    ],
    caps: [
        {
            code: 'cap.demo_swap',
            title: 'подменил показ демо-доступом',
            when: [{ op: 'checkpoint_done', checkpoint: 'pres.demo_swap' }],
            target: 'total',
            max: 4,
        },
    ],
    spirals: { enabled: false, minFull: 0, types: [] },
};

const raw = (
    code: string,
    status: 'done' | 'missed' | 'not_applicable',
    quote: string | null = status === 'done' ? `цитата ${code}` : null,
): MethodologyPassRaw['checkpoints'][number] => ({
    code,
    status,
    quote,
    startSec: null,
    endSec: null,
});

const view = (over: Partial<MethodologyAnalysisView> = {}) => ({
    callType: 'presentation',
    sections: [{ section: 'PRESENTATION' as const, relevance: 100, score: 9 }],
    score: 8,
    nextStep: { set: false },
    ...over,
});

const evaluate = (
    pass: MethodologyPassRaw,
    over: Partial<MethodologyAnalysisView> = {},
) =>
    evaluateMethodology({
        view: view(over),
        methodology: METHODOLOGY,
        pass,
        coreCaps: CORE_CAPS,
        norms: {},
    });

const statusOf = (
    result: ReturnType<typeof evaluate>,
    code: string,
): string | undefined =>
    result.methodology?.checkpoints.find(item => item.code === code)?.status;

describe('методика: правки ревью 02.12.2026', () => {
    describe('обрыв связи и пункт-ошибка (K2)', () => {
        it('винящий статус: у проверки — «пропущен», у ошибки — «была»', () => {
            expect(
                statusUnderConnectionLost('missed', true, true, 'check'),
            ).toBe('not_applicable');
            expect(statusUnderConnectionLost('done', true, true, 'check')).toBe(
                'done',
            );
            expect(statusUnderConnectionLost('done', true, true, 'error')).toBe(
                'not_applicable',
            );
            expect(
                statusUnderConnectionLost('missed', true, true, 'error'),
            ).toBe('missed');
            // Без обрыва и не о конце разговора — как есть.
            expect(
                statusUnderConnectionLost('done', true, false, 'error'),
            ).toBe('done');
            expect(
                statusUnderConnectionLost('done', false, true, 'error'),
            ).toBe('done');
        });

        it('модельная ошибка о конце разговора при обрыве: «была» → «не применимо», «не было» остаётся', () => {
            const pass = {
                checkpoints: [
                    raw('end.rude', 'done'),
                    raw('end.summary', 'missed'),
                ],
                spirals: null,
            };
            const dropped = evaluate(pass, { connectionLost: true });
            expect(statusOf(dropped, 'end.rude')).toBe('not_applicable');
            expect(statusOf(dropped, 'end.summary')).toBe('not_applicable');

            const notMade = evaluate(
                {
                    checkpoints: [raw('end.rude', 'missed')],
                    spirals: null,
                },
                { connectionLost: true },
            );
            expect(statusOf(notMade, 'end.rude')).toBe('missed');

            const whole = evaluate(pass);
            expect(statusOf(whole, 'end.rude')).toBe('done');
            expect(statusOf(whole, 'end.summary')).toBe('missed');
        });

        it('ошибка по правилу о конце разговора при обрыве не «была»', () => {
            const pass = { checkpoints: [], spirals: null };
            expect(statusOf(evaluate(pass), 'end.no_step')).toBe('done');
            expect(
                statusOf(
                    evaluate(pass, { connectionLost: true }),
                    'end.no_step',
                ),
            ).toBe('not_applicable');
        });
    });

    describe('ошибка без цитаты (K5)', () => {
        it('«была» без цитаты — «не применимо»: не считается и не срезает оценку', () => {
            // Шаг назначен — ошибка по правилу «шага нет» не допущена.
            const result = evaluate(
                {
                    checkpoints: [raw('pres.demo_swap', 'done', null)],
                    spirals: null,
                },
                { nextStep: { set: true } },
            );
            expect(statusOf(result, 'pres.demo_swap')).toBe('not_applicable');
            expect(result.methodology?.errorsFound).toBe(0);
            expect(result.capsTriggered.map(cap => cap.code)).not.toContain(
                'cap.demo_swap',
            );
            expect(result.score).toBe(8);
        });

        it('с цитатой — ошибка была и ограничитель срабатывает; у проверки «выполнен» без цитаты не трогается', () => {
            const result = evaluate({
                checkpoints: [
                    raw('pres.demo_swap', 'done'),
                    raw('pres.needs', 'done', '  '),
                ],
                spirals: null,
            });
            expect(statusOf(result, 'pres.demo_swap')).toBe('done');
            expect(result.score).toBe(4);
            expect(statusOf(result, 'pres.needs')).toBe('done');
        });
    });

    describe('пункты непроверенной группы (K1)', () => {
        it('нет ответа и группа не проверена — «не проверено» (unchecked), иначе — просто «не применимо»', () => {
            const result = evaluate({
                checkpoints: [raw('pres.needs', 'done')],
                spirals: null,
                groupsUnchecked: ['demo'],
            });
            const byCode = new Map(
                (result.methodology?.checkpoints ?? []).map(item => [
                    item.code,
                    item,
                ]),
            );
            expect(byCode.get('pres.demo_swap')).toMatchObject({
                status: 'not_applicable',
                unchecked: true,
            });
            // Группа end проверена, но модель пункт не вернула.
            expect(byCode.get('end.rude')?.status).toBe('not_applicable');
            expect(byCode.get('end.rude')).not.toHaveProperty('unchecked');
            expect(byCode.get('pres.needs')).not.toHaveProperty('unchecked');
        });
    });
});
