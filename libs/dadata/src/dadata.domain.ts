import type {
    DadataBankStatus,
    DadataBranchType,
    DadataOrgStatus,
    DadataOrgType,
} from './dadata.constants';

/** ФИО (для ИП и руководителя). */
export interface PersonName {
    surname: string | null;
    name: string | null;
    patronymic: string | null;
}

/** Руководитель юрлица. */
export interface OrganizationDirector {
    /** ФИО одной строкой, как в ЕГРЮЛ. */
    name: string;
    post: string | null;
}

/** Адрес, разобранный по частям (из data.address.data DaData); пустое — null. */
export interface AddressParts {
    postalCode: string | null;
    /** Регион с типом: «г Москва», «Московская обл». */
    region: string | null;
    /** Район с типом. */
    area: string | null;
    /** Город с типом; у городов федерального значения (совпадает с регионом) — null. */
    city: string | null;
    /** Населённый пункт с типом. */
    settlement: string | null;
    /** Улица с типом: «Волгоградский пр-кт». */
    street: string | null;
    /** Дом с типом: «д 42». */
    house: string | null;
    /** Корпус или строение с типом: «к 5». */
    block: string | null;
    /** Земельный участок с типом: «уч 5». */
    stead: string | null;
    /** Офис или квартира с типом: «помещ 1Н», «кв 12». */
    flat: string | null;
    /** Комната с типом: «ком 3». */
    room: string | null;
}

/** Реквизиты организации (юрлица или ИП) — наш доменный тип. */
export interface OrganizationRequisites {
    /** null, если DaData прислала тип, которого мы не знаем. */
    type: DadataOrgType | null;
    branchType: DadataBranchType | null;
    inn: string;
    kpp: string | null;
    /** ОГРН юрлица или ОГРНИП предпринимателя. */
    ogrn: string | null;
    fullName: string | null;
    shortName: string | null;
    /** Организационно-правовая форма: ООО, АО, ИП. */
    opf: string | null;
    /** Юридический адрес одной строкой. */
    address: string | null;
    /** Адрес по частям; нет разбора в ответе — не задан. */
    addressParts?: AddressParts;
    /** Руководитель; у ИП — null. */
    director: OrganizationDirector | null;
    /** ФИО предпринимателя; у юрлица — null. */
    person: PersonName | null;
    /** Дата регистрации, ISO (YYYY-MM-DD). */
    registrationDate: string | null;
    okpo: string | null;
    oktmo: string | null;
    okved: string | null;
    /** Статус; null — DaData прислала неизвестное значение. */
    status: DadataOrgStatus | null;
}

/** Реквизиты банка. */
export interface BankRequisites {
    bic: string;
    name: string | null;
    shortName: string | null;
    correspondentAccount: string | null;
    address: string | null;
    swift: string | null;
    inn: string | null;
    kpp: string | null;
    /** Регистрационный номер банка в ЦБ. */
    registrationNumber: string | null;
    status: DadataBankStatus | null;
}

/** Параметры поиска организации. */
export interface FindPartyOptions {
    /** КПП — найти конкретный филиал. */
    kpp?: string;
    type?: DadataOrgType;
    /** Сколько результатов вернуть (по умолчанию 10). */
    count?: number;
}
