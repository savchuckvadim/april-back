import { PozvonOptions } from '../lib/pozvon-options';
import { planPozvon, PozvonClient, toPozvonRows } from '../lib/pozvon-plan';

/**
 * Разбор прозвона — первый шаг прогона. Ничего не пишет, но именно он
 * решает судьбу сотен сделок: счётчики, исключения, какую сделку трогать
 * и какие дубли закрывать.
 */

const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';
const NOT_TOUCH = 'C97:UC_EEKDAI';

const options = (over?: Partial<PozvonOptions>): PozvonOptions => ({
    stage: { categoryId: '97', stageId: POZVON },
    restartStage: { categoryId: '97', stageId: DOZVON },
    skipStages: new Set([NOT_TOUCH]),
    ...over,
});

const client = (
    companyId: number,
    deals: ReadonlyArray<[number, string]>,
): PozvonClient => ({
    key: `company:${companyId}`,
    companyId,
    openBaseDeals: deals.map(([dealId, stageId]) => ({
        dealId,
        stageId,
        responsibleId: 643,
    })),
});

describe('planPozvon', () => {
    it('считает отправки, перезапуски и пропуски', () => {
        const plan = planPozvon(
            [
                client(1, [[10, 'C97:COLD']]),
                client(2, [[20, POZVON]]),
                client(3, [[30, NOT_TOUCH]]),
                client(4, []),
                client(5, [[50, DOZVON]]),
            ],
            options(),
        );
        expect(plan.toSend).toBe(2); // холодная и клиент без сделок
        expect(plan.toRestart).toBe(2); // прозвон и «Дозвон»
        expect(plan.skipped).toBe(1);
    });

    it('у исключённого клиента ничего не трогаем, даже дубли', () => {
        const plan = planPozvon(
            [
                client(1, [
                    [10, NOT_TOUCH],
                    [11, 'C97:COLD'],
                ]),
            ],
            options(),
        );
        expect(plan.items[0].action).toBe('skip');
        expect(plan.items[0].extraDeals).toEqual([]);
        expect(plan.items[0].note).toContain('исключени');
    });

    it('отправка: в работе остаётся самая свежая, остальные — в «Дубль»', () => {
        const plan = planPozvon(
            [
                client(1, [
                    [10, 'C97:COLD'],
                    [42, 'C97:WARM'],
                    [7, 'C97:NEW'],
                ]),
            ],
            options(),
        );
        expect(plan.items[0].baseDeal?.dealId).toBe(42);
        expect(
            plan.items[0].extraDeals.map(d => d.dealId).sort((a, b) => a - b),
        ).toEqual([7, 10]);
        expect(plan.items[0].note).toContain('Дубль');
    });

    it('перезапуск: остаётся сделка из прозвона, свежая из «Переговоров» — в «Дубль»', () => {
        // До 23.12.2026 по кругу шла свежая сделка из «Переговоров», а
        // сделка робота оставалась как есть.
        const plan = planPozvon(
            [
                client(1, [
                    [10, POZVON],
                    [11, 'C97:PREPARATION'],
                ]),
            ],
            options(),
        );
        expect(plan.items[0].action).toBe('restart');
        expect(plan.items[0].baseDeal?.dealId).toBe(10);
        expect(plan.items[0].extraDeals.map(d => d.dealId)).toEqual([11]);
    });

    it('клиент без открытой основной — отправка с созданием новой', () => {
        const plan = planPozvon([client(5, [])], options());
        expect(plan.items[0].action).toBe('send');
        expect(plan.items[0].baseDeal).toBeNull();
        expect(plan.items[0].note).toContain('будет создана новая');
    });

    it('«перезапустить всех»: ушедшего из стадий прозвона не отправляем, а пропускаем', () => {
        const plan = planPozvon(
            [client(1, [[10, 'C97:PREPARATION']])],
            options(),
            {
                restartOnly: true,
            },
        );
        expect(plan.items[0].action).toBe('skip');
        expect(plan.items[0].note).toContain('вне стадий прозвона');
        expect(plan.toSend).toBe(0);
    });

    it('строки разбора отдаются без объектов сделок', () => {
        const plan = planPozvon(
            [
                client(1, [
                    [10, POZVON],
                    [11, 'C97:COLD'],
                ]),
            ],
            options(),
        );
        const [row] = toPozvonRows(plan.items);
        expect(row).toEqual({
            companyId: 1,
            baseDealId: 10,
            action: 'restart',
            extraDealIds: [11],
            note: expect.stringContaining('перезапуск') as string,
        });
    });
});
