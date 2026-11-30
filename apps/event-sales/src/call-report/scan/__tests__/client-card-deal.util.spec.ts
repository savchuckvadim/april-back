import {
    companyIdFromBindings,
    contactIdFromBindings,
    dealIdForCaller,
    latestDealId,
    primaryCompanyId,
} from '../client-card-deal.util';

describe('companyIdFromBindings', () => {
    it('в связях звонка из карточки контакта есть и контакт, и компания — берётся компания', () => {
        expect(
            companyIdFromBindings([
                { entityTypeId: 3, entityId: 11 },
                { entityTypeId: 4, entityId: 22 },
            ]),
        ).toBe(22);
    });

    it('числа в строках (Битрикс отдаёт и так, и так)', () => {
        expect(
            companyIdFromBindings([
                { entityTypeId: '3', entityId: '11' },
                { entityTypeId: '4', entityId: '22' },
            ]),
        ).toBe(22);
    });

    it('нет компании в связях, пусто или нулевой id — null', () => {
        expect(companyIdFromBindings([])).toBeNull();
        expect(
            companyIdFromBindings([{ entityTypeId: 3, entityId: 11 }]),
        ).toBeNull();
        expect(
            companyIdFromBindings([{ entityTypeId: 4, entityId: 0 }]),
        ).toBeNull();
    });
});

describe('primaryCompanyId', () => {
    it('основная компания важнее порядка в списке', () => {
        expect(
            primaryCompanyId([
                { COMPANY_ID: 5 },
                { COMPANY_ID: 6, IS_PRIMARY: 'Y' },
            ]),
        ).toBe(6);
    });

    it('основной нет — первая; пусто — null', () => {
        expect(
            primaryCompanyId([{ COMPANY_ID: '5' }, { COMPANY_ID: '6' }]),
        ).toBe(5);
        expect(primaryCompanyId([])).toBeNull();
        expect(primaryCompanyId([{ COMPANY_ID: 0 }])).toBeNull();
    });
});

describe('latestDealId', () => {
    it('несколько сделок — самая свежая по дате изменения, порядок ответа не важен', () => {
        expect(
            latestDealId([
                { ID: 10, DATE_MODIFY: '2026-11-20T10:00:00+03:00' },
                { ID: 11, DATE_MODIFY: '2026-11-25T09:00:00+03:00' },
                { ID: 12, DATE_MODIFY: '2026-11-01T09:00:00+03:00' },
            ]),
        ).toBe(11);
    });

    it('даты равны или нечитаемы — больший номер', () => {
        expect(
            latestDealId([
                { ID: 10, DATE_MODIFY: '2026-11-20T10:00:00+03:00' },
                { ID: 12, DATE_MODIFY: '2026-11-20T10:00:00+03:00' },
            ]),
        ).toBe(12);
        expect(latestDealId([{ ID: 3 }, { ID: 7, DATE_MODIFY: 'вчера' }])).toBe(
            7,
        );
    });

    it('сделка с датой свежее сделки без даты', () => {
        expect(
            latestDealId([
                { ID: 99 },
                { ID: 5, DATE_MODIFY: '2026-11-01T00:00:00+03:00' },
            ]),
        ).toBe(5);
    });

    it('пусто или без читаемых номеров — null', () => {
        expect(latestDealId([])).toBeNull();
        expect(latestDealId([{ ID: 0 }, { ID: 'abc' }])).toBeNull();
    });
});

describe('contactIdFromBindings', () => {
    it('контакт дела смарт-процесса — из связей', () => {
        expect(
            contactIdFromBindings([
                { entityTypeId: 1064, entityId: 5 },
                { entityTypeId: 3, entityId: 11 },
                { entityTypeId: 4, entityId: 22 },
            ]),
        ).toBe(11);
    });

    it('нет контакта или нулевой id — null', () => {
        expect(contactIdFromBindings([])).toBeNull();
        expect(
            contactIdFromBindings([{ entityTypeId: 4, entityId: 22 }]),
        ).toBeNull();
        expect(
            contactIdFromBindings([{ entityTypeId: 3, entityId: 0 }]),
        ).toBeNull();
    });
});

describe('dealIdForCaller', () => {
    const deals = [
        {
            ID: 10,
            ASSIGNED_BY_ID: '39',
            DATE_MODIFY: '2026-11-10T10:00:00+03:00',
        },
        {
            ID: 11,
            ASSIGNED_BY_ID: '39',
            DATE_MODIFY: '2026-11-12T10:00:00+03:00',
        },
        {
            ID: 12,
            ASSIGNED_BY_ID: '557',
            DATE_MODIFY: '2026-11-28T10:00:00+03:00',
        },
    ];

    it('сделка звонившего важнее более свежей чужой; из его сделок — самая свежая', () => {
        expect(dealIdForCaller(deals, 39)).toBe(11);
    });

    it('у звонившего сделок нет — самая свежая сделка любого ответственного', () => {
        expect(dealIdForCaller(deals, 327)).toBe(12);
    });

    it('сделок нет вовсе — null', () => {
        expect(dealIdForCaller([], 39)).toBeNull();
    });

    it('ответственный числом и строкой — один и тот же человек', () => {
        expect(dealIdForCaller([{ ID: 5, ASSIGNED_BY_ID: 39 }], 39)).toBe(5);
    });
});
