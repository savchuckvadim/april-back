import { ClientCardDealFinder } from '../client-card-deal.finder';
import {
    CallScanOwnerResolver,
    ownerKindOf,
} from '../call-scan-owner.resolver';
import {
    activityOf,
    makeFakeBitrix,
    SALES_BASE_CATEGORY,
    type FakeBitrixData,
} from './call-scan-bitrix.fake';

const DEAL = 2;

const LEAD = 1;

const CONTACT = 3;

const COMPANY = 4;

const SMART = 1064;

const CALLER = 39;

const OPEN_DEAL = {
    ID: 700,
    COMPANY_ID: '22',
    CATEGORY_ID: SALES_BASE_CATEGORY,
    CLOSED: 'N' as const,
    ASSIGNED_BY_ID: String(CALLER),
    DATE_MODIFY: '2026-11-20T10:00:00+03:00',
};

const make = (
    allCalls: boolean,
    data: FakeBitrixData = {},
    categoryId: string | null = SALES_BASE_CATEGORY,
) => {
    const fake = makeFakeBitrix(data);
    const resolver = new CallScanOwnerResolver(
        'gsr.bitrix24.ru',
        allCalls ? new ClientCardDealFinder(fake.bitrix, categoryId) : null,
    );
    return { ...fake, resolver };
};

describe('ownerKindOf', () => {
    it.each([
        [DEAL, 'deal'],
        [LEAD, 'lead'],
        [CONTACT, 'contact'],
        [COMPANY, 'company'],
        [SMART, 'smart'],
        [128, 'smart'],
    ])('тип владельца %i — «%s»', (typeId, kind) => {
        expect(ownerKindOf(activityOf(typeId, 1) as never)).toBe(kind);
    });
});

describe('CallScanOwnerResolver: сделка и лид — как всегда', () => {
    it.each([
        [DEAL, 'deal'],
        [LEAD, 'lead'],
    ])(
        'владелец %i — звонок идёт к своей сущности без запросов к Битриксу',
        async (typeId, entityType) => {
            const { resolver, bindingList, getList } = make(true);
            await expect(
                resolver.resolve(activityOf(typeId, 555), 101, CALLER),
            ).resolves.toEqual({
                kind: 'owner',
                entityType,
                ownerId: 555,
                viaClientCard: false,
                resolvedDeal: false,
                ownerKind: entityType,
            });
            expect(bindingList).not.toHaveBeenCalled();
            expect(getList).not.toHaveBeenCalled();
        },
    );
});

describe('CallScanOwnerResolver: настройка «все звонки сотрудников» выключена', () => {
    it.each([CONTACT, COMPANY, SMART])(
        'владелец %i — пропуск как «не сделка», запросов поиска нет',
        async typeId => {
            const { resolver, bindingList, companyItemsGet, getList } = make(
                false,
                { deals: [OPEN_DEAL] },
            );
            const result = await resolver.resolve(
                activityOf(typeId, 22),
                101,
                CALLER,
            );
            expect(result).toMatchObject({ kind: 'skip', reason: 'nonDeal' });
            expect(bindingList).not.toHaveBeenCalled();
            expect(companyItemsGet).not.toHaveBeenCalled();
            expect(getList).not.toHaveBeenCalled();
        },
    );
});

describe('CallScanOwnerResolver: настройка включена — берём всё', () => {
    it('контакт с компанией и сделкой → звонок по этой сделке', async () => {
        const { resolver } = make(true, {
            bindings: {
                101: [
                    { entityTypeId: CONTACT, entityId: 11 },
                    { entityTypeId: COMPANY, entityId: 22 },
                ],
            },
            deals: [OPEN_DEAL],
        });
        await expect(
            resolver.resolve(activityOf(CONTACT, 11), 101, CALLER),
        ).resolves.toEqual({
            kind: 'owner',
            entityType: 'deal',
            ownerId: 700,
            viaClientCard: true,
            resolvedDeal: true,
            ownerKind: 'contact',
        });
    });

    it('у компании сделки нет — звонок берётся по компании (без карточки)', async () => {
        const { resolver } = make(true, {});
        await expect(
            resolver.resolve(activityOf(COMPANY, 22), 101, CALLER),
        ).resolves.toEqual({
            kind: 'owner',
            entityType: 'company',
            ownerId: 22,
            viaClientCard: true,
            resolvedDeal: false,
            ownerKind: 'company',
        });
    });

    it('контакт без компании и без сделки — звонок берётся по контакту', async () => {
        const { resolver } = make(true, {
            bindings: { 101: [{ entityTypeId: CONTACT, entityId: 11 }] },
        });
        await expect(
            resolver.resolve(activityOf(CONTACT, 11), 101, CALLER),
        ).resolves.toMatchObject({
            entityType: 'contact',
            ownerId: 11,
            resolvedDeal: false,
        });
    });

    it('смарт-процесс без компании и контакта в связях — звонок берётся без сущности', async () => {
        const { resolver } = make(true, {});
        await expect(
            resolver.resolve(activityOf(SMART, 5), 101, CALLER),
        ).resolves.toEqual({
            kind: 'owner',
            entityType: 'none',
            ownerId: 0,
            viaClientCard: true,
            resolvedDeal: false,
            ownerKind: 'smart',
        });
    });

    it('смарт-процесс со связью на компанию и сделкой — звонок по сделке', async () => {
        const { resolver } = make(true, {
            bindings: { 101: [{ entityTypeId: COMPANY, entityId: 22 }] },
            deals: [OPEN_DEAL],
        });
        await expect(
            resolver.resolve(activityOf(SMART, 5), 101, CALLER),
        ).resolves.toMatchObject({
            entityType: 'deal',
            ownerId: 700,
            ownerKind: 'smart',
        });
    });
});
