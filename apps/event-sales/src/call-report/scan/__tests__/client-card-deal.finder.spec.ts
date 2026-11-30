import { ClientCardDealFinder } from '../client-card-deal.finder';
import {
    activityOf,
    makeFakeBitrix,
    SALES_BASE_CATEGORY,
    type FakeBitrixData,
    type FakeDeal,
} from './call-scan-bitrix.fake';

const CONTACT = 3;
const COMPANY = 4;
const SMART = 1064;
const CALLER = 39;

const deal = (overrides: Partial<FakeDeal> & { ID: number }): FakeDeal => ({
    COMPANY_ID: '22',
    CATEGORY_ID: SALES_BASE_CATEGORY,
    CLOSED: 'N',
    ASSIGNED_BY_ID: String(CALLER),
    DATE_MODIFY: '2026-11-20T10:00:00+03:00',
    ...overrides,
});

const make = (
    data: FakeBitrixData,
    categoryId: string | null = SALES_BASE_CATEGORY,
) => {
    const fake = makeFakeBitrix(data);
    return {
        ...fake,
        finder: new ClientCardDealFinder(fake.bitrix, categoryId),
    };
};

const CONTACT_CALL_BINDINGS = {
    101: [
        { entityTypeId: CONTACT, entityId: 11 },
        { entityTypeId: COMPANY, entityId: 22 },
    ],
};

describe('ClientCardDealFinder: звонок из карточки контакта', () => {
    it('компания — из связей дела; сделка звонившего в «ОП Основная» найдена', async () => {
        const { finder, getList, companyItemsGet } = make({
            bindings: CONTACT_CALL_BINDINGS,
            deals: [deal({ ID: 700 })],
        });
        await expect(
            finder.find(activityOf(CONTACT, 11), 101, CALLER),
        ).resolves.toEqual({ dealId: 700, companyId: 22, contactId: 11 });
        expect(companyItemsGet).not.toHaveBeenCalled();
        expect(getList).toHaveBeenCalledWith(
            {
                COMPANY_ID: '22',
                CATEGORY_ID: SALES_BASE_CATEGORY,
                CLOSED: 'N',
            },
            ['ID', 'DATE_MODIFY', 'ASSIGNED_BY_ID'],
            { DATE_MODIFY: 'DESC' },
        );
    });

    it('в связях компании нет — берётся компания самого контакта (основная)', async () => {
        const { finder, companyItemsGet } = make({
            bindings: { 101: [{ entityTypeId: CONTACT, entityId: 11 }] },
            contactCompanies: {
                11: [{ COMPANY_ID: 33 }, { COMPANY_ID: 22, IS_PRIMARY: 'Y' }],
            },
            deals: [deal({ ID: 700 })],
        });
        await expect(
            finder.find(activityOf(CONTACT, 11), 101, CALLER),
        ).resolves.toMatchObject({ dealId: 700, companyId: 22 });
        expect(companyItemsGet).toHaveBeenCalledWith(11);
    });

    it('компании нет вовсе — сделка ищется по контакту', async () => {
        const { finder, getList } = make({
            bindings: { 101: [{ entityTypeId: CONTACT, entityId: 11 }] },
            deals: [
                deal({ ID: 800, COMPANY_ID: undefined, CONTACT_ID: 11 }),
                deal({ ID: 801, COMPANY_ID: undefined, CONTACT_ID: 12 }),
            ],
        });
        await expect(
            finder.find(activityOf(CONTACT, 11), 101, CALLER),
        ).resolves.toEqual({ dealId: 800, companyId: null, contactId: 11 });
        expect(getList).toHaveBeenCalledWith(
            expect.objectContaining({ CONTACT_ID: 11 }),
            expect.anything(),
            expect.anything(),
        );
    });

    it('контакт без компании и без сделок — клиент найден, сделки нет', async () => {
        const { finder } = make({
            bindings: { 101: [{ entityTypeId: CONTACT, entityId: 11 }] },
        });
        await expect(
            finder.find(activityOf(CONTACT, 11), 101, CALLER),
        ).resolves.toEqual({ dealId: null, companyId: null, contactId: 11 });
    });
});

describe('ClientCardDealFinder: звонок из карточки компании и смарт-процесса', () => {
    it('владелец-компания — она сама, связи дела не запрашиваются', async () => {
        const { finder, bindingList } = make({ deals: [deal({ ID: 700 })] });
        await expect(
            finder.find(activityOf(COMPANY, 22), 102, CALLER),
        ).resolves.toEqual({ dealId: 700, companyId: 22, contactId: null });
        expect(bindingList).not.toHaveBeenCalled();
    });

    it('дело смарт-процесса: компания и контакт — из связей дела', async () => {
        const { finder, bindingList } = make({
            bindings: {
                103: [
                    { entityTypeId: SMART, entityId: 5 },
                    { entityTypeId: CONTACT, entityId: 11 },
                    { entityTypeId: COMPANY, entityId: 22 },
                ],
            },
            deals: [deal({ ID: 700 })],
        });
        await expect(
            finder.find(activityOf(SMART, 5), 103, CALLER),
        ).resolves.toEqual({ dealId: 700, companyId: 22, contactId: 11 });
        expect(bindingList).toHaveBeenCalledWith(103);
    });

    it('дело смарт-процесса: в связях только контакт — компания контакта', async () => {
        const { finder } = make({
            bindings: { 103: [{ entityTypeId: CONTACT, entityId: 11 }] },
            contactCompanies: { 11: [{ COMPANY_ID: 22 }] },
            deals: [deal({ ID: 700 })],
        });
        await expect(
            finder.find(activityOf(SMART, 5), 103, CALLER),
        ).resolves.toEqual({ dealId: 700, companyId: 22, contactId: 11 });
    });

    it('дело смарт-процесса без связей — клиента нет, сделку не ищем', async () => {
        const { finder, getList } = make({ deals: [deal({ ID: 700 })] });
        await expect(
            finder.find(activityOf(SMART, 5), 103, CALLER),
        ).resolves.toEqual({ dealId: null, companyId: null, contactId: null });
        expect(getList).not.toHaveBeenCalled();
    });
});

describe('ClientCardDealFinder: какая сделка подходит для контекста', () => {
    const dealFor = async (deals: FakeDeal[], caller = CALLER) =>
        (
            await make({ deals }).finder.find(
                activityOf(COMPANY, 22),
                102,
                caller,
            )
        ).dealId;

    it('сделка звонившего важнее более свежей чужой', async () => {
        await expect(
            dealFor([
                deal({ ID: 700, DATE_MODIFY: '2026-11-10T10:00:00+03:00' }),
                deal({
                    ID: 701,
                    ASSIGNED_BY_ID: '557',
                    DATE_MODIFY: '2026-11-28T10:00:00+03:00',
                }),
            ]),
        ).resolves.toBe(700);
    });

    it('у звонившего сделок нет — самая свежая открытая сделка компании у любого ответственного', async () => {
        await expect(
            dealFor([
                deal({
                    ID: 700,
                    ASSIGNED_BY_ID: '557',
                    DATE_MODIFY: '2026-11-10T10:00:00+03:00',
                }),
                deal({
                    ID: 701,
                    ASSIGNED_BY_ID: '327',
                    DATE_MODIFY: '2026-11-25T10:00:00+03:00',
                }),
            ]),
        ).resolves.toBe(701);
    });

    it('закрытая сделка и сделка другой воронки не подходят никому', async () => {
        await expect(
            dealFor([
                deal({ ID: 700, CLOSED: 'Y' }),
                deal({ ID: 701, CATEGORY_ID: '17' }),
            ]),
        ).resolves.toBeNull();
    });

    it('сделка другой компании не подходит', async () => {
        await expect(
            dealFor([deal({ ID: 700, COMPANY_ID: '99' })]),
        ).resolves.toBeNull();
    });

    it('несколько сделок звонившего — самая свежая по дате изменения', async () => {
        await expect(
            dealFor([
                deal({ ID: 700, DATE_MODIFY: '2026-11-10T10:00:00+03:00' }),
                deal({ ID: 701, DATE_MODIFY: '2026-11-25T10:00:00+03:00' }),
                deal({ ID: 702, DATE_MODIFY: '2026-11-01T10:00:00+03:00' }),
            ]),
        ).resolves.toBe(701);
    });

    it('воронки «ОП Основная» на портале нет — сделки не ищем, клиент определяется', async () => {
        const { finder, getList } = make({ deals: [deal({ ID: 700 })] }, null);
        await expect(
            finder.find(activityOf(COMPANY, 22), 102, CALLER),
        ).resolves.toEqual({ dealId: null, companyId: 22, contactId: null });
        expect(getList).not.toHaveBeenCalled();
    });
});

describe('ClientCardDealFinder: кэш на проход', () => {
    it('две записи одной компании — один поиск сделки', async () => {
        const { finder, getList } = make({ deals: [deal({ ID: 700 })] });
        await finder.find(activityOf(COMPANY, 22), 102, CALLER);
        await finder.find(activityOf(COMPANY, 22), 103, CALLER);
        expect(getList).toHaveBeenCalledTimes(1);
    });

    it('кэшируется и «сделок нет»', async () => {
        const { finder, getList } = make({});
        await finder.find(activityOf(COMPANY, 22), 102, CALLER);
        await finder.find(activityOf(COMPANY, 22), 103, CALLER);
        expect(getList).toHaveBeenCalledTimes(1);
    });

    it('параллельные записи одной компании — тоже один поиск', async () => {
        const { finder, getList } = make({ deals: [deal({ ID: 700 })] });
        await Promise.all([
            finder.find(activityOf(COMPANY, 22), 102, CALLER),
            finder.find(activityOf(COMPANY, 22), 103, CALLER),
        ]);
        expect(getList).toHaveBeenCalledTimes(1);
    });

    it('разные звонившие по одной компании — один поиск, у каждого своя сделка', async () => {
        const { finder, getList } = make({
            deals: [
                deal({ ID: 700 }),
                deal({ ID: 701, ASSIGNED_BY_ID: '557' }),
            ],
        });
        await expect(
            finder.find(activityOf(COMPANY, 22), 102, CALLER),
        ).resolves.toMatchObject({ dealId: 700 });
        await expect(
            finder.find(activityOf(COMPANY, 22), 103, 557),
        ).resolves.toMatchObject({ dealId: 701 });
        expect(getList).toHaveBeenCalledTimes(1);
    });

    it('звонки из карточек контакта и компании одной компании делят поиск', async () => {
        const { finder, getList } = make({
            bindings: CONTACT_CALL_BINDINGS,
            deals: [deal({ ID: 700 })],
        });
        await finder.find(activityOf(CONTACT, 11), 101, CALLER);
        await finder.find(activityOf(COMPANY, 22), 102, CALLER);
        expect(getList).toHaveBeenCalledTimes(1);
    });

    it('сбой Битрикса не кэшируется: следующий звонок пробует снова', async () => {
        const failing = make({ failWith: new Error('QUERY_LIMIT_EXCEEDED') });
        await expect(
            failing.finder.find(activityOf(COMPANY, 22), 102, CALLER),
        ).rejects.toThrow('QUERY_LIMIT_EXCEEDED');
        await expect(
            failing.finder.find(activityOf(COMPANY, 22), 103, CALLER),
        ).rejects.toThrow('QUERY_LIMIT_EXCEEDED');
        expect(failing.getList).toHaveBeenCalledTimes(2);
    });
});
