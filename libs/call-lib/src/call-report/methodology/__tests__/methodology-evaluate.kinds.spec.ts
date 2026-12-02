import { CORE_CAPS } from '../core-caps.const';
import {
    checkpointCounters,
    evaluateMethodology,
} from '../methodology-evaluate';
import type {
    CheckpointResult,
    MethodologyAnalysisView,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';
import { POLYANSKY_METHODOLOGY } from '../polyansky.methodology';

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

/** Методика: две проверки, пункт о клиенте и две ошибки (одна необязательная). */
const METHODOLOGY: Methodology = {
    code: 'kinds',
    title: 'Виды пунктов',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    checkpoints: [
        checkpoint('pres.needs'),
        checkpoint('pres.step'),
        checkpoint('pres.client_wants', { subject: 'client' }),
        checkpoint('pres.demo_swap', { kind: 'error' }),
        checkpoint('pres.price_early', { kind: 'error' }),
        checkpoint('pres.slang', { kind: 'error', mandatory: false }),
    ],
    caps: [
        {
            code: 'cap.demo_swap',
            title: 'подменил показ демо-доступом',
            when: [{ op: 'checkpoint_done', checkpoint: 'pres.demo_swap' }],
            target: 'total',
            max: 4,
        },
        {
            code: 'cap.no_price_error',
            title: 'реакция на отсутствие ошибки',
            when: [{ op: 'checkpoint_missed', checkpoint: 'pres.price_early' }],
            target: 'PRESENTATION',
            max: 9,
        },
    ],
    spirals: { enabled: false, minFull: 0, types: [] },
};

const VIEW: MethodologyAnalysisView = {
    callType: 'presentation',
    sections: [{ section: 'PRESENTATION', relevance: 100, score: 10 }],
    score: 8,
};

const raw = (
    code: string,
    status: 'done' | 'missed' | 'not_applicable',
): MethodologyPassRaw['checkpoints'][number] => ({
    code,
    status,
    quote: status === 'done' ? `цитата ${code}` : null,
    startSec: null,
    endSec: null,
});

const PASS: MethodologyPassRaw = {
    checkpoints: [
        raw('pres.needs', 'done'),
        raw('pres.step', 'missed'),
        raw('pres.client_wants', 'done'),
        // Ошибка была.
        raw('pres.demo_swap', 'done'),
        // Ошибки не было.
        raw('pres.price_early', 'missed'),
        raw('pres.slang', 'done'),
    ],
    spirals: null,
};

const evaluate = (pass: MethodologyPassRaw | null = PASS) =>
    evaluateMethodology({
        view: VIEW,
        methodology: METHODOLOGY,
        pass,
        coreCaps: CORE_CAPS,
        norms: {},
    });

/**
 * Пункты-ошибки и пункты о клиенте (01.12.2026): ошибки не входят в долю
 * выполнения, у них свои счётчики; ограничители видят сырой статус.
 */
describe('методика: вид пункта и слова клиента в итоге', () => {
    it('доля выполнения — только проверки; ошибки — свои счётчики по обязательным', () => {
        const outcome = evaluate().methodology;

        // Проверки: needs done, step missed, client_wants done → 2 из 3.
        expect(outcome?.checkpointsDone).toBe(2);
        expect(outcome?.checkpointsTotal).toBe(3);
        // Обязательные ошибки: demo_swap была, price_early — нет.
        expect(outcome?.errorsFound).toBe(1);
        expect(outcome?.errorsChecked).toBe(2);
    });

    it('итог пункта несёт вид и чьи слова — только когда они не по умолчанию', () => {
        const byCode = new Map(
            (evaluate().methodology?.checkpoints ?? []).map(item => [
                item.code,
                item,
            ]),
        );
        expect(byCode.get('pres.demo_swap')).toMatchObject({
            kind: 'error',
            status: 'done',
            quote: 'цитата pres.demo_swap',
        });
        expect(byCode.get('pres.client_wants')).toMatchObject({
            subject: 'client',
        });
        expect(Object.keys(byCode.get('pres.needs') ?? {})).toEqual(
            expect.not.arrayContaining(['kind', 'subject']),
        );
        expect(byCode.get('pres.client_wants')?.kind).toBeUndefined();
    });

    it('ограничитель на checkpoint_done пункта-ошибки срабатывает, когда ошибка была', () => {
        const result = evaluate();
        expect(result.score).toBe(4);
        expect(result.capsTriggered.map(cap => cap.code)).toEqual([
            'cap.demo_swap',
            'cap.no_price_error',
        ]);

        const clean = evaluate({
            ...PASS,
            checkpoints: PASS.checkpoints.map(item =>
                item.code === 'pres.demo_swap'
                    ? raw('pres.demo_swap', 'missed')
                    : item,
            ),
        });
        expect(clean.score).toBe(8);
        expect(clean.capsTriggered.map(cap => cap.code)).toEqual([
            'cap.no_price_error',
        ]);
        expect(clean.methodology?.errorsFound).toBe(0);
    });

    it('модель не ответила — ошибки «не применимо», проверено ноль', () => {
        const outcome = evaluate(null).methodology;
        expect(outcome?.errorsFound).toBe(0);
        expect(outcome?.errorsChecked).toBe(0);
        expect(outcome?.checkpointsTotal).toBe(0);
    });

    it('непроверенные группы режима групп переходят из ответа прохода в итог', () => {
        const outcome = evaluate({
            ...PASS,
            checkpoints: PASS.checkpoints.filter(
                item => item.code !== 'pres.step',
            ),
            groupsUnchecked: ['demo'],
        }).methodology;
        expect(outcome?.groupsUnchecked).toEqual(['demo']);
        expect(
            outcome?.checkpoints.find(item => item.code === 'pres.step')
                ?.status,
        ).toBe('not_applicable');
    });

    it('методика без новых полей — итог без новых ключей (как раньше)', () => {
        const outcome = evaluateMethodology({
            view: VIEW,
            methodology: POLYANSKY_METHODOLOGY,
            pass: null,
            coreCaps: CORE_CAPS,
            norms: {},
        }).methodology;
        expect(Object.keys(outcome ?? {})).toEqual([
            'code',
            'version',
            'title',
            'checkpoints',
            'checkpointsDone',
            'checkpointsTotal',
            'spirals',
            'spiralsFull',
            'spiralsMinFull',
        ]);
        for (const item of outcome?.checkpoints ?? []) {
            expect(Object.keys(item)).toEqual([
                'code',
                'title',
                'status',
                'mandatory',
                'source',
                'quote',
                'startSec',
                'endSec',
            ]);
        }
    });

    it('счётчики по готовым итогам пунктов: без ошибок — без счётчиков ошибок', () => {
        const result = (
            code: string,
            status: CheckpointResult['status'],
            over: Partial<CheckpointResult> = {},
        ): CheckpointResult => ({
            code,
            title: code,
            status,
            mandatory: true,
            source: 'model',
            quote: null,
            startSec: null,
            endSec: null,
            ...over,
        });
        expect(
            checkpointCounters([result('a', 'done'), result('b', 'missed')]),
        ).toEqual({ checkpointsDone: 1, checkpointsTotal: 2 });
        expect(
            checkpointCounters([
                result('a', 'done'),
                result('e', 'not_applicable', { kind: 'error' }),
            ]),
        ).toEqual({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            errorsFound: 0,
            errorsChecked: 0,
        });
    });
});
