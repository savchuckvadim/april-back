import { Logger } from '@nestjs/common';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { ClientCardDealFinder } from '../client-card-deal.finder';
import {
    CallScanOwnerResolver,
    createClientCardDealFinder,
} from '../call-scan-owner.resolver';
import {
    activityOf,
    makeFakeBitrix,
    SALES_BASE_CATEGORY,
    type FakeBitrixData,
} from './call-scan-bitrix.fake';

const CONTACT = 3;

const COMPANY = 4;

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

describe('CallScanOwnerResolver: настройка включена — берём всё', () => {
    it('сделка есть только у другого сотрудника — всё равно берётся, как контекст', async () => {
        const { resolver } = make(true, {
            deals: [{ ...OPEN_DEAL, ASSIGNED_BY_ID: '557' }],
        });
        await expect(
            resolver.resolve(activityOf(COMPANY, 22), 101, CALLER),
        ).resolves.toMatchObject({ entityType: 'deal', ownerId: 700 });
    });

    it('у дела нет записи — пропуск «без записи», поиск не тратим', async () => {
        const { resolver, bindingList, getList } = make(true, {
            deals: [OPEN_DEAL],
        });
        await expect(
            resolver.resolve(activityOf(COMPANY, 22, false), 101, CALLER),
        ).resolves.toEqual({
            kind: 'skip',
            reason: 'noAudio',
            ownerKind: 'company',
        });
        expect(bindingList).not.toHaveBeenCalled();
        expect(getList).not.toHaveBeenCalled();
    });

    it('сбой Битрикса при поиске — звонок берётся без сделки, предупреждение в журнал', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { resolver } = make(true, {
            failWith: new Error('QUERY_LIMIT_EXCEEDED'),
        });
        await expect(
            resolver.resolve(activityOf(COMPANY, 22), 101, CALLER),
        ).resolves.toMatchObject({
            kind: 'owner',
            entityType: 'company',
            ownerId: 22,
            resolvedDeal: false,
        });
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('QUERY_LIMIT_EXCEEDED'),
        );
        warn.mockRestore();
    });

    it('сбой Битрикса у звонка из контакта — берётся по контакту', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { resolver } = make(true, { failWith: new Error('boom') });
        await expect(
            resolver.resolve(activityOf(CONTACT, 11), 101, CALLER),
        ).resolves.toMatchObject({ entityType: 'contact', ownerId: 11 });
        warn.mockRestore();
    });

    it('на портале нет воронки «ОП Основная» — сделок не ищем, звонок берётся по компании', async () => {
        const { resolver, getList } = make(true, { deals: [OPEN_DEAL] }, null);
        await expect(
            resolver.resolve(activityOf(COMPANY, 22), 101, CALLER),
        ).resolves.toMatchObject({ entityType: 'company', ownerId: 22 });
        expect(getList).not.toHaveBeenCalled();
    });
});

describe('createClientCardDealFinder', () => {
    const { bitrix } = makeFakeBitrix();
    const portalWith = (bitrixId: string | null) => ({
        getDealCategoryByCode: jest.fn((code: PbxDealCategoryCodeEnum) =>
            code === PbxDealCategoryCodeEnum.sales_base && bitrixId
                ? { bitrixId }
                : undefined,
        ),
    });

    it('режим выключен — поисковика нет, портал не спрашивается', () => {
        const portal = portalWith('15');
        expect(
            createClientCardDealFinder({
                domain: 'gsr.bitrix24.ru',
                mode: 'off',
                bitrix,
                portal: portal as never,
            }),
        ).toBeNull();
        expect(portal.getDealCategoryByCode).not.toHaveBeenCalled();
    });

    it('включён — воронка «ОП Основная» берётся по коду sales_base из модели портала', () => {
        const portal = portalWith('15');
        expect(
            createClientCardDealFinder({
                domain: 'gsr.bitrix24.ru',
                mode: 'on',
                bitrix,
                portal: portal as never,
            }),
        ).toBeInstanceOf(ClientCardDealFinder);
        expect(portal.getDealCategoryByCode).toHaveBeenCalledWith(
            PbxDealCategoryCodeEnum.sales_base,
        );
    });

    it.each([
        ['на портале нет такой воронки', portalWith(null) as never],
        ['модели портала нет вовсе', undefined],
    ])(
        '%s — поисковик всё равно есть (звонки берутся), в журнал предупреждение',
        (_name, portal) => {
            const warn = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => undefined);
            expect(
                createClientCardDealFinder({
                    domain: 'gsr.bitrix24.ru',
                    mode: 'on',
                    bitrix,
                    portal,
                }),
            ).toBeInstanceOf(ClientCardDealFinder);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('не найдена воронка «ОП Основная»'),
            );
            warn.mockRestore();
        },
    );
});
