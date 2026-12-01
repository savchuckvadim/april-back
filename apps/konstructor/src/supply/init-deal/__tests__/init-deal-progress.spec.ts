import {
    decideAfterVerify,
    decideInitDealStart,
    emptyInitDealProgress,
    INIT_DEAL_STEPS,
    InitDealProgress,
    planInitDealStep,
} from '../lib/init-deal-progress';

const progressWith = (over: Partial<InitDealProgress>): InitDealProgress => ({
    ...emptyInitDealProgress(),
    ...over,
});

/**
 * Начало прогона: вторую сделку не создаём, пока есть хоть один след
 * первой — в заявке или в журнале.
 */
describe('decideInitDealStart', () => {
    it('«Сделка заведена» в заявке — выход', () => {
        expect(
            decideInitDealStart({
                rpaDone: true,
                rpaDealId: 501,
                progress: null,
            }),
        ).toEqual({ kind: 'done' });
    });

    it('пусто везде — создаём', () => {
        expect(
            decideInitDealStart({
                rpaDone: false,
                rpaDealId: null,
                progress: null,
            }),
        ).toEqual({ kind: 'create' });
    });

    it('«Сервисная сделка» есть, не заведена — доделываем по журналу той же сделки', () => {
        const progress = progressWith({ dealId: 501 });
        expect(
            decideInitDealStart({
                rpaDone: false,
                rpaDealId: 501,
                progress,
            }),
        ).toEqual({ kind: 'resume', dealId: 501, progress });
    });

    it('журнал о другой сделке — доделываем без журнала', () => {
        expect(
            decideInitDealStart({
                rpaDone: false,
                rpaDealId: 777,
                progress: progressWith({ dealId: 501 }),
            }),
        ).toEqual({ kind: 'resume', dealId: 777, progress: null });
    });

    it('в заявке пусто, журнал знает сделку — проверяем и берём её', () => {
        const progress = progressWith({ dealId: 501, rpaLinked: false });
        expect(
            decideInitDealStart({
                rpaDone: false,
                rpaDealId: null,
                progress,
            }),
        ).toEqual({ kind: 'adopt', dealId: 501, progress });
    });

    it('создание начиналось без ответа — сначала ищем', () => {
        expect(
            decideInitDealStart({
                rpaDone: false,
                rpaDealId: null,
                progress: progressWith({
                    dealCreateStartedAt: '2026-12-01T10:00:00.000Z',
                }),
            }),
        ).toEqual({
            kind: 'verify-created',
            startedAt: '2026-12-01T10:00:00.000Z',
        });
    });

    it('полей на портале нет — верим журналу', () => {
        expect(
            decideInitDealStart({
                rpaDone: null,
                rpaDealId: undefined,
                progress: progressWith({
                    dealId: 501,
                    doneAt: '2026-12-01T10:00:00.000Z',
                }),
            }),
        ).toEqual({ kind: 'done' });
        const progress = progressWith({ dealId: 501 });
        expect(
            decideInitDealStart({
                rpaDone: null,
                rpaDealId: undefined,
                progress,
            }),
        ).toEqual({ kind: 'resume', dealId: 501, progress });
    });

    it('поле «Сделка заведена» есть — отметка журнала его не подменяет', () => {
        // человек очистил поля, чтобы завести заново: журнал помнит «заведена»
        expect(
            decideInitDealStart({
                rpaDone: false,
                rpaDealId: null,
                progress: progressWith({
                    dealId: 501,
                    doneAt: '2026-12-01T10:00:00.000Z',
                }),
            }).kind,
        ).toBe('adopt');
    });
});

describe('planInitDealStep', () => {
    it('свежий журнал: всё, что не начиналось, — выполнить', () => {
        const progress = emptyInitDealProgress();
        for (const step of INIT_DEAL_STEPS) {
            expect(planInitDealStep(step, progress)).toBe('run');
        }
    });

    it('прошедший шаг пропускается', () => {
        const progress = progressWith({
            steps: { 'rpa-comment': { state: 'done', at: 'x' } },
        });
        expect(planInitDealStep('rpa-comment', progress)).toBe('skip');
    });

    it('упавший шаг повторяется — вызов не прошёл', () => {
        const progress = progressWith({
            steps: {
                'deal-comment': { state: 'failed', at: 'x', error: '500' },
                files: { state: 'failed', at: 'x' },
            },
        });
        expect(planInitDealStep('deal-comment', progress)).toBe('run');
        expect(planInitDealStep('files', progress)).toBe('run');
    });

    it('начатый и брошенный: перезапись и проверка — повтор, одиночный вызов — людям', () => {
        const progress = progressWith({
            steps: {
                snapshot: { state: 'started', at: 'x' },
                products: { state: 'started', at: 'x' },
                'ork-tasks': { state: 'started', at: 'x' },
            },
        });
        expect(planInitDealStep('snapshot', progress)).toBe('run');
        expect(planInitDealStep('products', progress)).toBe('run');
        expect(planInitDealStep('ork-tasks', progress)).toBe('manual');
    });

    it('без журнала повторяются только шаги с проверкой', () => {
        expect(planInitDealStep('products', null)).toBe('run');
        expect(planInitDealStep('variants', null)).toBe('run');
        expect(planInitDealStep('files', null)).toBe('manual');
        expect(planInitDealStep('rpa-comment', null)).toBe('manual');
        expect(planInitDealStep('ork-history', null)).toBe('manual');
    });

    it('журнал partial: шага нет — исход неизвестен', () => {
        const progress = progressWith({
            partial: true,
            steps: { files: { state: 'done', at: 'x' } },
        });
        expect(planInitDealStep('files', progress)).toBe('skip');
        expect(planInitDealStep('snapshot', progress)).toBe('manual');
        expect(planInitDealStep('products', progress)).toBe('run');
    });
});

describe('decideAfterVerify', () => {
    it('одна сделка — она и есть', () => {
        expect(decideAfterVerify([501])).toEqual({
            kind: 'adopt',
            dealId: 501,
        });
    });

    it('ни одной — создание не прошло', () => {
        expect(decideAfterVerify([])).toEqual({ kind: 'create' });
    });

    it('несколько или искать не по чему — людям', () => {
        expect(decideAfterVerify([501, 502]).kind).toBe('manual');
        expect(decideAfterVerify(null).kind).toBe('manual');
    });
});
