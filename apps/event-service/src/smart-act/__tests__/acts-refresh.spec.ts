import { Logger } from '@nestjs/common';
import { IBXDeal, IBXProductRowRow } from '@/modules/bitrix';
import {
    CONTRACT,
    DOMAIN,
    servicePortal,
} from '../../service-deals/__tests__/helpers/service-funnel.fixture';
import { FakeActPortal } from './helpers/fake-act-portal';

jest.mock('@/shared', () => ({
    ...jest.requireActual<object>('@/shared'),
    delay: () => Promise.resolve(),
}));

/** Идёт второй месяц договора из трёх. */
const NOW = new Date('2027-02-10T12:00:00+03:00');

const deal = (ID: string, overrides: Record<string, unknown> = {}): IBXDeal =>
    ({
        ID,
        COMPANY_ID: '5',
        ASSIGNED_BY_ID: '12',
        CLOSED: 'N',
        [CONTRACT.start]: '2027-01-01T03:00:00+03:00',
        [CONTRACT.end]: '2027-03-31T03:00:00+03:00',
        ...overrides,
    }) as unknown as IBXDeal;

type RunJob = Parameters<ReturnType<FakeActPortal['processor']>['handle']>[0];

const run = (
    portal: FakeActPortal,
    data: { dealId?: number; withTasks?: boolean } = {},
): Promise<void> =>
    portal.processor().handle({ data: { domain: DOMAIN, ...data } } as RunJob);

describe('пересчёт актов на портале, который не gsr', () => {
    let logs: jest.SpyInstance;
    let errors: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers({
            now: NOW,
            doNotFake: [
                'nextTick',
                'setImmediate',
                'setTimeout',
                'setInterval',
            ],
        });
        logs = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    const telegram = (): string[] =>
        (logs.mock.calls as [string, { telegram?: boolean }?][])
            .filter(([, meta]) => meta?.telegram)
            .map(([text]) => text);

    const withDeals = (...deals: IBXDeal[]): FakeActPortal => {
        const portal = new FakeActPortal();
        portal.deals = deals;
        for (const { ID } of deals) {
            portal.rows.set(`D:${ID}`, [
                {
                    productName: 'Комплект',
                    quantity: 3,
                    measureName: 'мес.',
                    price: 100,
                } as IBXProductRowRow,
            ]);
        }
        return portal;
    };

    it('акт на каждый месяц договора — в полях своего портала', async () => {
        const portal = withDeals(deal('77'));
        await run(portal);

        expect([...portal.domains]).toEqual([DOMAIN]);
        expect(
            portal.items.map(item => ({
                deal: item.parentId2,
                stage: item.stageId,
                from: String(item.ufCrm57PeriodFrom).slice(0, 10),
                to: String(item.ufCrm57PeriodTo).slice(0, 10),
                months: item.ufCrm57ProductCount,
            })),
        ).toEqual([
            {
                deal: 77,
                stage: 'DT1052_9:SUCCESS',
                from: '2027-01-01',
                to: '2027-01-31',
                months: 1,
            },
            {
                deal: 77,
                stage: 'DT1052_9:CLIENT',
                from: '2027-02-01',
                to: '2027-02-28',
                months: 1,
            },
            {
                deal: 77,
                stage: 'DT1052_9:PREPARATION',
                from: '2027-03-01',
                to: '2027-03-31',
                months: 1,
            },
        ]);
    });

    it('второй запуск узнаёт свои акты и ничего не пишет', async () => {
        const portal = withDeals(deal('77'));
        await run(portal);
        portal.writes.length = 0;
        await run(portal);
        expect(portal.writes).toEqual([]);
        expect(portal.items).toHaveLength(3);
    });

    it('весь портал — одна сводка; задачи ставятся по неполным сделкам', async () => {
        const portal = withDeals(
            deal('77'),
            deal('78', { [CONTRACT.end]: '' }),
            deal('79', { CLOSED: 'Y' }),
        );
        await run(portal, { withTasks: true });

        expect(portal.tasks).toEqual([
            expect.objectContaining({
                TITLE: '⚠️ Нет поля "Конец договора"',
                RESPONSIBLE_ID: 12,
                UF_CRM_TASK: ['CO_5', 'D_78'],
            }),
        ]);
        expect(telegram()).toEqual([
            [
                `🧾 Пересчёт актов: ${DOMAIN}`,
                'Проверено сделок: 3',
                'Без дат договора или товаров: 1',
                'Поставлено задач ответственным: 1',
            ].join('\n'),
        ]);
    });

    it('одна сделка по хуку — без сводки и без чужих сделок', async () => {
        const portal = withDeals(deal('77'), deal('80'));
        await run(portal, { dealId: 77 });
        expect(new Set(portal.items.map(item => item.parentId2))).toEqual(
            new Set([77]),
        );
        expect(telegram()).toEqual([]);
    });

    it.each([
        [
            'нет смарт-процесса актов',
            () => new FakeActPortal(servicePortal({ smarts: [] })),
        ],
        [
            'у актов на портале нет поля PRODUCT_COUNT',
            () => {
                const portal = new FakeActPortal();
                delete portal.fields.ufCrm57ProductCount;
                return portal;
            },
        ],
        [
            'у сделок портала нет полей с датами договора',
            () =>
                new FakeActPortal(
                    servicePortal({
                        deals: [{ bitrixfields: [], categories: [] }],
                    }),
                ),
        ],
    ])(
        '%s — ошибка в Telegram, в Битрикс ничего не пишем',
        async (reason, create) => {
            const portal = create();
            // Такую сделку пересчёт начал бы со сдвига даты договора.
            portal.deals = [
                deal('77', { [CONTRACT.start]: '2026-12-01T03:00:00+03:00' }),
            ];
            await expect(run(portal)).rejects.toThrow(reason);
            expect(portal.writes).toEqual([]);
            expect(errors).toHaveBeenCalledWith(
                expect.stringContaining(`Пересчёт актов ${DOMAIN}: не удалось`),
                { telegram: true, domain: DOMAIN },
            );
        },
    );
});
