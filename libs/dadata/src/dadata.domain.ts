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

/** Реквизиты организации (юрлица или ИП) — наш доменный тип. */
export interface OrganizationRequisites {
    type: DadataOrgType;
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
