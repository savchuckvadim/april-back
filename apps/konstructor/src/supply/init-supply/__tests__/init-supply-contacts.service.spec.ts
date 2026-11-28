import { BitrixService } from '@lib/bitrix';
import { InitSupplyDto } from '../dto/init-supply.dto';
import * as contactsLib from '../lib/init-supply-contacts';
import {
    InitSupplyContactsService,
    MAX_CONTACT_LINKS_PER_RUN,
} from '../services/contacts/init-supply-contacts.service';

type Binding = {
    CONTACT_ID: number;
    SORT?: number;
    IS_PRIMARY?: 'Y' | 'N';
};

interface FakeOptions {
    dealItems?: Binding[];
    companyItems?: Binding[];
    /** COMPANY_ID, который отдаёт crm.deal.get. */
    dealCompanyId?: string;
    failDealItems?: boolean;
    failCompanyItems?: boolean;
    failDealGet?: boolean;
    /** Контакты, привязку которых Битрикс отклоняет. */
    rejectAdd?: number[];
    /** Контакты, которые уже привязаны к моменту вызова (ответ false). */
    alreadyLinked?: number[];
}

const fakeBitrix = (options: FakeOptions = {}) => {
    const deal = {
        get: jest.fn(() =>
            options.failDealGet
                ? Promise.reject(new Error('сделка недоступна'))
                : Promise.resolve({
                      result: {
                          ID: '35018',
                          COMPANY_ID: options.dealCompanyId,
                      },
                  }),
        ),
        contactItemsGet: jest.fn(() =>
            options.failDealItems
                ? Promise.reject(new Error('Битрикс не ответил'))
                : Promise.resolve({ result: options.dealItems ?? [] }),
        ),
        contactAdd: jest.fn(
            (_dealId: number, fields: { CONTACT_ID: number; SORT?: number }) =>
                options.rejectAdd?.includes(fields.CONTACT_ID)
                    ? Promise.reject(new Error('нет прав на контакт'))
                    : Promise.resolve({
                          result: !options.alreadyLinked?.includes(
                              fields.CONTACT_ID,
                          ),
                      }),
        ),
        // методы, которые стирают или заменяют набор: их звать нельзя
        contactItemsSet: jest.fn(),
        contactItemsDelete: jest.fn(),
        update: jest.fn(),
    };
    const company = {
        contactItemsGet: jest.fn(() =>
            options.failCompanyItems
                ? Promise.reject(new Error('компания недоступна'))
                : Promise.resolve({ result: options.companyItems ?? [] }),
        ),
    };
    return {
        bitrix: { deal, company } as unknown as BitrixService,
        deal,
        company,
    };
};

const dtoOf = (over: Partial<InitSupplyDto> = {}): InitSupplyDto =>
    Object.assign(new InitSupplyDto(), {
        domain: 'gsr.bitrix24.ru',
        dealId: 35018,
        companyId: 32442,
        bxContacts: [],
        ...over,
    });

const formContacts = (...ids: string[]) => ids.map(ID => ({ ID }));

const run = (dto: InitSupplyDto, options: FakeOptions = {}) => {
    const fake = fakeBitrix(options);
    const service = new InitSupplyContactsService();
    return { ...fake, result: service.sync(dto, fake.bitrix) };
};

/** Привязанные контакты в порядке вызовов crm.deal.contact.add. */
const addedIds = (deal: ReturnType<typeof fakeBitrix>['deal']): number[] =>
    deal.contactAdd.mock.calls.map(([, fields]) => fields.CONTACT_ID);

describe('InitSupplyContactsService: сбор списка контактов', () => {
    it('форма, сделка и компания объединяются без дублей', async () => {
        const { result } = run(
            dtoOf({ bxContacts: formContacts('20', '21') }),
            {
                dealItems: [
                    { CONTACT_ID: 21, SORT: 100, IS_PRIMARY: 'Y' },
                    { CONTACT_ID: 22, SORT: 200, IS_PRIMARY: 'N' },
                ],
                companyItems: [
                    { CONTACT_ID: 22, SORT: 100, IS_PRIMARY: 'Y' },
                    { CONTACT_ID: 23, SORT: 200, IS_PRIMARY: 'N' },
                ],
            },
        );

        const { contactIds, warnings } = await result;

        expect(contactIds).toEqual([20, 21, 22, 23]);
        expect(warnings).toEqual([]);
    });

    it('форма пуста: контакты сделки и компании попадают в список, основной контакт сделки первый', async () => {
        const { result } = run(dtoOf(), {
            dealItems: [
                { CONTACT_ID: 5, SORT: 100, IS_PRIMARY: 'N' },
                { CONTACT_ID: 6, SORT: 200, IS_PRIMARY: 'Y' },
            ],
            companyItems: [{ CONTACT_ID: 7, SORT: 100, IS_PRIMARY: 'Y' }],
        });

        expect((await result).contactIds).toEqual([6, 5, 7]);
    });

    it('мусорные id из формы отбрасываются, дубли формы схлопываются', async () => {
        const { result } = run(
            dtoOf({ bxContacts: formContacts('9', '', 'abc', '9', '0') }),
        );

        expect((await result).contactIds).toEqual([9]);
    });

    it('bxContacts не пришёл вовсе: шаг работает по сделке и компании', async () => {
        const { result } = run(
            dtoOf({ bxContacts: undefined as unknown as never }),
            { companyItems: [{ CONTACT_ID: 3, IS_PRIMARY: 'Y' }] },
        );

        expect((await result).contactIds).toEqual([3]);
    });
});

describe('InitSupplyContactsService: привязка к сделке', () => {
    it('добавляются только контакты, которых в сделке нет', async () => {
        const { result, deal } = run(dtoOf(), {
            dealItems: [
                { CONTACT_ID: 1, SORT: 100, IS_PRIMARY: 'Y' },
                { CONTACT_ID: 2, SORT: 200, IS_PRIMARY: 'N' },
            ],
            companyItems: [
                { CONTACT_ID: 2, SORT: 100, IS_PRIMARY: 'Y' },
                { CONTACT_ID: 3, SORT: 200, IS_PRIMARY: 'N' },
                { CONTACT_ID: 4, SORT: 300, IS_PRIMARY: 'N' },
            ],
        });

        const { linked, contactIds } = await result;

        expect(addedIds(deal)).toEqual([3, 4]);
        expect(linked).toEqual([3, 4]);
        expect(contactIds).toEqual([1, 2, 3, 4]);
    });

    it('привязка точечная: набор сделки не заменяется и не стирается, сделка не обновляется', async () => {
        const { result, deal } = run(dtoOf(), {
            dealItems: [{ CONTACT_ID: 1, SORT: 100, IS_PRIMARY: 'Y' }],
            companyItems: [{ CONTACT_ID: 2 }, { CONTACT_ID: 3 }],
        });

        await result;

        expect(deal.contactItemsSet).not.toHaveBeenCalled();
        expect(deal.contactItemsDelete).not.toHaveBeenCalled();
        expect(deal.update).not.toHaveBeenCalled();
    });

    it('основной контакт сделки не перехватывается: IS_PRIMARY не передаётся, SORT идёт после привязанных', async () => {
        const { result, deal } = run(dtoOf(), {
            dealItems: [
                { CONTACT_ID: 1, SORT: 100, IS_PRIMARY: 'Y' },
                { CONTACT_ID: 2, SORT: 400, IS_PRIMARY: 'N' },
            ],
            companyItems: [
                { CONTACT_ID: 3, IS_PRIMARY: 'Y' },
                { CONTACT_ID: 4, IS_PRIMARY: 'N' },
            ],
        });

        await result;

        expect(deal.contactAdd.mock.calls).toEqual([
            [35018, { CONTACT_ID: 3, SORT: 410 }],
            [35018, { CONTACT_ID: 4, SORT: 420 }],
        ]);
    });

    it('сделка без контактов: SORT не передаётся, основной контакт компании идёт первым', async () => {
        const { result, deal } = run(dtoOf(), {
            dealItems: [],
            companyItems: [
                { CONTACT_ID: 8, SORT: 200, IS_PRIMARY: 'N' },
                { CONTACT_ID: 7, SORT: 300, IS_PRIMARY: 'Y' },
            ],
        });

        const { contactIds } = await result;

        expect(deal.contactAdd.mock.calls).toEqual([
            [35018, { CONTACT_ID: 7 }],
            [35018, { CONTACT_ID: 8 }],
        ]);
        expect(contactIds).toEqual([7, 8]);
    });

    it('контакт из формы, которого нет в сделке, тоже привязывается', async () => {
        const { result, deal } = run(
            dtoOf({ bxContacts: formContacts('50') }),
            { dealItems: [{ CONTACT_ID: 1, SORT: 100, IS_PRIMARY: 'Y' }] },
        );

        const { linked } = await result;

        expect(addedIds(deal)).toEqual([50]);
        expect(linked).toEqual([50]);
    });

    it('все контакты уже в сделке: привязок нет', async () => {
        const { result, deal } = run(dtoOf(), {
            dealItems: [
                { CONTACT_ID: 1, IS_PRIMARY: 'Y' },
                { CONTACT_ID: 2, IS_PRIMARY: 'N' },
            ],
            companyItems: [{ CONTACT_ID: 2 }, { CONTACT_ID: 1 }],
        });

        const { linked, warnings } = await result;

        expect(deal.contactAdd).not.toHaveBeenCalled();
        expect(linked).toEqual([]);
        expect(warnings).toEqual([]);
    });

    it('контакт успели привязать вручную (ответ false): он не считается привязанным нами и не ошибка', async () => {
        const { result } = run(dtoOf(), {
            dealItems: [{ CONTACT_ID: 1, IS_PRIMARY: 'Y' }],
            companyItems: [{ CONTACT_ID: 2 }, { CONTACT_ID: 3 }],
            alreadyLinked: [2],
        });

        const { linked, warnings } = await result;

        expect(linked).toEqual([3]);
        expect(warnings).toEqual([]);
    });

    it('сделки нет: привязывать некуда, но контакты компании идут в список', async () => {
        const { result, deal } = run(dtoOf({ dealId: null }), {
            companyItems: [{ CONTACT_ID: 4 }],
        });

        const { contactIds, linked } = await result;

        expect(deal.contactItemsGet).not.toHaveBeenCalled();
        expect(deal.contactAdd).not.toHaveBeenCalled();
        expect(contactIds).toEqual([4]);
        expect(linked).toEqual([]);
    });

    it('компании в запросе нет: она берётся из сделки', async () => {
        const { result, company, deal } = run(dtoOf({ companyId: null }), {
            dealCompanyId: '777',
            dealItems: [{ CONTACT_ID: 1, IS_PRIMARY: 'Y' }],
            companyItems: [{ CONTACT_ID: 2 }],
        });

        const { contactIds } = await result;

        expect(deal.get).toHaveBeenCalledTimes(1);
        expect(company.contactItemsGet).toHaveBeenCalledWith(777);
        expect(contactIds).toEqual([1, 2]);
        expect(addedIds(deal)).toEqual([2]);
    });

    it('у сделки нет компании: контакты компании не читаются', async () => {
        const { result, company } = run(dtoOf({ companyId: null }), {
            dealCompanyId: '0',
            dealItems: [{ CONTACT_ID: 1, IS_PRIMARY: 'Y' }],
        });

        const { contactIds } = await result;

        expect(company.contactItemsGet).not.toHaveBeenCalled();
        expect(contactIds).toEqual([1]);
    });

    it('за один запуск привязывается не больше лимита, остальное в предупреждении', async () => {
        const total = MAX_CONTACT_LINKS_PER_RUN + 5;
        const companyItems = Array.from({ length: total }, (_, index) => ({
            CONTACT_ID: 1000 + index,
        }));
        const { result, deal } = run(dtoOf(), { companyItems });

        const { linked, contactIds, warnings } = await result;

        expect(deal.contactAdd).toHaveBeenCalledTimes(
            MAX_CONTACT_LINKS_PER_RUN,
        );
        expect(linked).toHaveLength(MAX_CONTACT_LINKS_PER_RUN);
        // в поле RPA контакты идут все, лимит касается только привязки
        expect(contactIds).toHaveLength(total);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain(
            `${MAX_CONTACT_LINKS_PER_RUN} контактов из ${total}`,
        );
    });
});

describe('InitSupplyContactsService: сбои не роняют шаг', () => {
    it('Битрикс отклонил один контакт: остальные привязаны, причина в предупреждении, список полный', async () => {
        const { result, deal } = run(dtoOf(), {
            dealItems: [{ CONTACT_ID: 1, IS_PRIMARY: 'Y' }],
            companyItems: [
                { CONTACT_ID: 2 },
                { CONTACT_ID: 3 },
                { CONTACT_ID: 4 },
            ],
            rejectAdd: [3],
        });

        const { linked, contactIds, warnings } = await result;

        expect(addedIds(deal)).toEqual([2, 3, 4]);
        expect(linked).toEqual([2, 4]);
        expect(contactIds).toEqual([1, 2, 3, 4]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('35018');
        expect(warnings[0]).toContain('3 (нет прав на контакт)');
    });

    it('контакты компании не прочитаны: предупреждение, список из формы и сделки', async () => {
        const { result, deal } = run(
            dtoOf({ bxContacts: formContacts('20') }),
            {
                dealItems: [{ CONTACT_ID: 1, IS_PRIMARY: 'Y' }],
                failCompanyItems: true,
            },
        );

        const { contactIds, linked, warnings } = await result;

        expect(contactIds).toEqual([20, 1]);
        expect(addedIds(deal)).toEqual([20]);
        expect(linked).toEqual([20]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('компании 32442');
        expect(warnings[0]).toContain('компания недоступна');
    });

    it('контакты сделки не прочитаны: привязка пропущена, чтобы не гадать о недостающих, список из формы и компании', async () => {
        const { result, deal } = run(
            dtoOf({ bxContacts: formContacts('20') }),
            {
                failDealItems: true,
                companyItems: [{ CONTACT_ID: 2 }],
            },
        );

        const { contactIds, linked, warnings } = await result;

        expect(deal.contactAdd).not.toHaveBeenCalled();
        expect(linked).toEqual([]);
        expect(contactIds).toEqual([20, 2]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('привязка пропущена');
    });

    it('компания сделки не прочитана: предупреждение, остальное работает', async () => {
        const { result } = run(dtoOf({ companyId: null }), {
            failDealGet: true,
            dealItems: [{ CONTACT_ID: 1, IS_PRIMARY: 'Y' }],
        });

        const { contactIds, warnings } = await result;

        expect(contactIds).toEqual([1]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('сделки 35018 не прочитана');
    });

    it('всё недоступно: в список идут контакты формы, шаг не бросает', async () => {
        const { result } = run(
            dtoOf({ bxContacts: formContacts('20', '21') }),
            {
                failDealItems: true,
                failCompanyItems: true,
            },
        );

        const { contactIds, linked, warnings } = await result;

        expect(contactIds).toEqual([20, 21]);
        expect(linked).toEqual([]);
        expect(warnings).toHaveLength(2);
    });

    it('неожиданный сбой внутри шага не пробрасывается наружу', async () => {
        const merge = jest
            .spyOn(contactsLib, 'mergeSupplyContactIds')
            .mockImplementationOnce(() => {
                throw new Error('сбой сборки списка');
            });
        const { bitrix, deal } = fakeBitrix({
            dealItems: [{ CONTACT_ID: 1, IS_PRIMARY: 'Y' }],
            companyItems: [{ CONTACT_ID: 2 }],
        });

        const result = await new InitSupplyContactsService().sync(
            dtoOf({ bxContacts: formContacts('20') }),
            bitrix,
        );

        merge.mockRestore();
        // в список идут контакты формы, к сделке ничего не привязывается
        expect(result.contactIds).toEqual([20]);
        expect(result.linked).toEqual([]);
        expect(deal.contactAdd).not.toHaveBeenCalled();
        expect(result.warnings).toHaveLength(1);
        expect(result.warnings[0]).toContain('сбой сборки списка');
    });

    it('bxContacts не массивом читается как пустая форма', async () => {
        const { result } = run(dtoOf({ bxContacts: {} as unknown as never }), {
            companyItems: [{ CONTACT_ID: 2 }],
        });

        expect((await result).contactIds).toEqual([2]);
    });

    it('ответ contact.items.get не массивом читается как пустой набор', async () => {
        const fake = fakeBitrix({ companyItems: [{ CONTACT_ID: 2 }] });
        fake.deal.contactItemsGet.mockResolvedValue({
            result: { error: 'странный ответ' },
        } as never);

        const result = await new InitSupplyContactsService().sync(
            dtoOf(),
            fake.bitrix,
        );

        expect(result.contactIds).toEqual([2]);
        expect(result.warnings).toEqual([]);
    });
});
