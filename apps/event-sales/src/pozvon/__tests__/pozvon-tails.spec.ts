import type { PozvonDeal } from '../lib/pozvon-decision';
import type { PozvonPlan, PozvonPlanItem } from '../lib/pozvon-plan';
import {
    hasTails,
    PozvonTailDeal,
    PozvonTails,
    tailClientsOf,
    tailElementTitle,
    tailsSummary,
    withTailNotes,
} from '../lib/pozvon-tails';

/**
 * Хвосты клиента — чистые функции: что написать в разбор, есть ли что
 * закрывать, какие клиенты попадают в чтение хвостов и как разбор
 * пояснит, что закроется. Бьют по ошибкам, которые стоят деньги: пропущенный
 * клиент с живыми задачами или лишнее «закроем» в разборе, которого не будет.
 */

const tails = (over: Partial<PozvonTails> = {}): PozvonTails => ({
    deals: [],
    tasks: [],
    elements: [],
    ...over,
});

const deal = (dealId: number, responsibleId = 643): PozvonDeal => ({
    dealId,
    stageId: 'C97:COLD',
    responsibleId,
});

/** Сделка-спутник (ТМЦ): у хвоста важна воронка, а не стадия. */
const tailDeal = (dealId: number): PozvonTailDeal => ({
    dealId,
    categoryId: '103',
    responsibleId: 643,
});

const planItem = (
    over: Partial<PozvonPlanItem> & Pick<PozvonPlanItem, 'key'>,
): PozvonPlanItem => ({
    companyId: 0,
    action: 'send',
    baseDeal: null,
    extraDeals: [],
    note: 'отправка в прозвон',
    ...over,
});

const planOf = (items: PozvonPlanItem[]): PozvonPlan => ({
    items,
    toSend: items.filter(item => item.action === 'send').length,
    toRestart: items.filter(item => item.action === 'restart').length,
    skipped: items.filter(item => item.action === 'skip').length,
});

describe('tailsSummary', () => {
    it('пишет все виды хвостов с количеством', () => {
        expect(
            tailsSummary(
                tails({
                    deals: [tailDeal(1), tailDeal(2)],
                    tasks: [{ taskId: 5, responsibleId: 643 }],
                    elements: [
                        { smart: 'pres', itemId: 7, responsibleId: 643 },
                        { smart: 'zpr', itemId: 8, responsibleId: 643 },
                    ],
                }),
            ),
        ).toBe(
            'сделок — 2, задач — 1, презентаций — 1, звонков по решению — 1',
        );
    });

    it('нули не пишет', () => {
        expect(
            tailsSummary(
                tails({
                    deals: [tailDeal(1)],
                    elements: [{ smart: 'pres', itemId: 7, responsibleId: 0 }],
                }),
            ),
        ).toBe('сделок — 1, презентаций — 1');
    });

    it('хвостов нет — пустая строка', () => {
        expect(tailsSummary(tails())).toBe('');
    });
});

describe('hasTails', () => {
    it('пусто или не найдено — хвостов нет', () => {
        expect(hasTails(undefined)).toBe(false);
        expect(hasTails(tails())).toBe(false);
    });

    it('хотя бы одна задача, сделка или элемент смарта — есть', () => {
        expect(
            hasTails(tails({ tasks: [{ taskId: 1, responsibleId: 1 }] })),
        ).toBe(true);
        expect(hasTails(tails({ deals: [tailDeal(2)] }))).toBe(true);
        expect(
            hasTails(
                tails({
                    elements: [{ smart: 'zpr', itemId: 3, responsibleId: 0 }],
                }),
            ),
        ).toBe(true);
    });
});

describe('tailClientsOf', () => {
    it('пропущенные клиенты не попадают в чтение хвостов', () => {
        const clients = tailClientsOf([
            planItem({
                key: 'company:1',
                companyId: 1,
                action: 'skip',
                baseDeal: deal(10),
            }),
            planItem({ key: 'company:2', companyId: 2, baseDeal: deal(20) }),
        ]);
        expect(clients.map(client => client.key)).toEqual(['company:2']);
    });

    it('основная и лишние основные попадают вместе', () => {
        const [client] = tailClientsOf([
            planItem({
                key: 'company:2',
                companyId: 2,
                baseDeal: deal(20),
                extraDeals: [deal(21), deal(22)],
            }),
        ]);
        expect(client).toEqual({
            key: 'company:2',
            companyId: 2,
            baseDealIds: [20, 21, 22],
        });
    });

    it('отправка без открытой основной — без сделок; клиент без компании — по своей сделке', () => {
        const clients = tailClientsOf([
            planItem({ key: 'company:3', companyId: 3, baseDeal: null }),
            planItem({ key: 'deal:30', companyId: 0, baseDeal: deal(30) }),
        ]);
        expect(clients).toEqual([
            { key: 'company:3', companyId: 3, baseDealIds: [] },
            { key: 'deal:30', companyId: 0, baseDealIds: [30] },
        ]);
    });
});

describe('tailClientsOf без промежуточной стадии', () => {
    it('перезапуск не выполняется — его хвосты не читаем, отправку — читаем', () => {
        const items = [
            planItem({ key: 'company:1', action: 'restart' }),
            planItem({ key: 'company:2', action: 'send' }),
        ];
        expect(tailClientsOf(items, false).map(item => item.key)).toEqual([
            'company:2',
        ]);
        expect(tailClientsOf(items, true)).toHaveLength(2);
    });
});

describe('tailElementTitle', () => {
    it('называет смарт по-русски, а не кодом', () => {
        expect(tailElementTitle({ smart: 'pres', itemId: 5 })).toBe(
            'карточка «Презентации» #5',
        );
        expect(tailElementTitle({ smart: 'zpr', itemId: 6 })).toBe(
            'карточка «Звонки по решению» #6',
        );
    });
});

describe('withTailNotes', () => {
    it('дописывает в разбор, что закроется, и не трогает остальных', () => {
        const plan = planOf([
            planItem({
                key: 'company:1',
                companyId: 1,
                baseDeal: deal(10),
                note: 'отправка в прозвон: сделка 10',
            }),
            planItem({
                key: 'company:2',
                companyId: 2,
                baseDeal: deal(20),
                note: 'отправка в прозвон: сделка 20',
            }),
        ]);
        const result = withTailNotes(
            plan,
            new Map([
                [
                    'company:1',
                    tails({
                        deals: [tailDeal(31)],
                        tasks: [{ taskId: 1, responsibleId: 643 }],
                    }),
                ],
            ]),
        );
        expect(result.items[0].note).toBe(
            'отправка в прозвон: сделка 10; закроем хвосты: сделок — 1, задач — 1',
        );
        expect(result.items[1]).toBe(plan.items[1]);
    });

    it('клиент без хвостов — строка разбора не меняется', () => {
        const plan = planOf([
            planItem({
                key: 'company:1',
                companyId: 1,
                note: 'отправка в прозвон: сделка 0',
            }),
        ]);
        const result = withTailNotes(plan, new Map([['company:1', tails()]]));
        expect(result.items[0]).toBe(plan.items[0]);
    });

    it('исходный разбор не мутирует', () => {
        const plan = planOf([
            planItem({
                key: 'company:1',
                companyId: 1,
                baseDeal: deal(10),
                note: 'отправка в прозвон: сделка 10',
            }),
        ]);
        const result = withTailNotes(
            plan,
            new Map([
                [
                    'company:1',
                    tails({
                        elements: [
                            { smart: 'pres', itemId: 4, responsibleId: 643 },
                        ],
                    }),
                ],
            ]),
        );
        expect(plan.items[0].note).toBe('отправка в прозвон: сделка 10');
        expect(result).not.toBe(plan);
        expect(result.items).not.toBe(plan.items);
        expect(result.items[0].note).toBe(
            'отправка в прозвон: сделка 10; закроем хвосты: презентаций — 1',
        );
    });
});
