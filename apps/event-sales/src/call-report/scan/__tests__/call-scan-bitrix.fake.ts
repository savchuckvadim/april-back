import type { BitrixService } from '@lib/bitrix';
import type { IBXActivity } from '@lib/bitrix/domain/activity/interfaces/bx-activity.interface';

/** Номер воронки «ОП Основная» на тестовом портале. */
export const SALES_BASE_CATEGORY = '15';

/** Сделка тестового портала: поля, по которым фильтрует поиск. */
export interface FakeDeal {
    ID: number;
    COMPANY_ID?: string;
    CONTACT_ID?: number;
    CATEGORY_ID: string;
    CLOSED: 'Y' | 'N';
    ASSIGNED_BY_ID: string;
    DATE_MODIFY: string;
}

/** Связи дела: тип и номер элемента. */
export interface FakeBinding {
    entityTypeId: number;
    entityId: number;
}

export interface FakeBitrixData {
    deals?: FakeDeal[];
    /** Связи дел по номеру дела. */
    bindings?: Record<number, FakeBinding[]>;
    /** Компании контактов (crm.contact.company.items.get). */
    contactCompanies?: Record<
        number,
        { COMPANY_ID: number; IS_PRIMARY?: 'Y' | 'N' }[]
    >;
    /** Все запросы Битрикса падают с этой ошибкой. */
    failWith?: Error;
}

/** Условия фильтра сделок, которые понимает фальшивый Битрикс. */
type DealFilter = Partial<Record<keyof FakeDeal, string | number>>;

const matches = (deal: FakeDeal, filter: DealFilter): boolean =>
    (Object.keys(filter) as (keyof FakeDeal)[]).every(
        key => String(deal[key]) === String(filter[key]),
    );

/**
 * Фальшивый Битрикс для поиска сделки по звонку из карточки клиента: связи
 * дел, компании контактов и список сделок с настоящей фильтрацией по
 * равенству (воронка, «не закрыта», ответственный, компания или контакт) и
 * сортировкой по дате изменения. Считает вызовы — по ним тесты проверяют
 * «запросов нет» и «один поиск на компанию».
 */
export function makeFakeBitrix(data: FakeBitrixData = {}) {
    const guard = <T>(value: T): Promise<T> =>
        data.failWith ? Promise.reject(data.failWith) : Promise.resolve(value);

    const bindingList = jest.fn((activityId: number) =>
        guard(data.bindings?.[Number(activityId)] ?? []),
    );
    const companyItemsGet = jest.fn((contactId: number) =>
        guard({ result: data.contactCompanies?.[Number(contactId)] ?? [] }),
    );
    const getList = jest.fn(
        (
            filter: DealFilter,
            _select?: string[],
            order?: Record<string, string>,
        ) => {
            const found = (data.deals ?? []).filter(deal =>
                matches(deal, filter),
            );
            // Порядок ответа Битрикса сознательно «неправильный»: по возрастанию.
            const sorted = [...found].sort((a, b) =>
                order?.DATE_MODIFY
                    ? a.DATE_MODIFY.localeCompare(b.DATE_MODIFY)
                    : 0,
            );
            return guard({ result: sorted });
        },
    );
    const bitrix = {
        activity: { bindingList },
        contact: { companyItemsGet },
        deal: { getList },
    } as unknown as BitrixService;
    return { bitrix, bindingList, companyItemsGet, getList };
}

/** Дело звонка с владельцем: контакт (3), компания (4), сделка (2), лид (1), смарт (1064). */
export const activityOf = (
    ownerTypeId: number,
    ownerId = 555,
    withFiles = true,
): IBXActivity =>
    ({
        ID: '1',
        OWNER_ID: String(ownerId),
        OWNER_TYPE_ID: String(ownerTypeId),
        FILES: withFiles ? [{ id: 9, url: 'http://f' }] : undefined,
    }) as unknown as IBXActivity;
