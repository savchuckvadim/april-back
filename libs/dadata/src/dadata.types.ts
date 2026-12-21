import type {
    DadataBranchType,
    DadataOrgStatus,
    DadataOrgType,
} from './dadata.constants';

/**
 * Ответ DaData: только используемые поля. Всё необязательное помечено null —
 * DaData присылает null для незаполненного, а часть полей не приходит вовсе.
 * Даты — Unix-время в миллисекундах.
 */

/** Разобранный адрес (data.address.data в ответе findById/party). */
export interface DadataAddressData {
    postal_code?: string | null;
    region_with_type?: string | null;
    area_with_type?: string | null;
    city_with_type?: string | null;
    settlement_with_type?: string | null;
    street_with_type?: string | null;
    house_type?: string | null;
    house?: string | null;
    block_type?: string | null;
    block?: string | null;
    flat_type?: string | null;
    flat?: string | null;
    stead_type?: string | null;
    stead?: string | null;
    room_type?: string | null;
    room?: string | null;
}

export interface DadataAddress {
    value?: string | null;
    data?: DadataAddressData | null;
}

export interface DadataPartyData {
    inn: string;
    kpp?: string | null;
    ogrn?: string | null;
    ogrn_date?: number | null;
    okpo?: string | null;
    oktmo?: string | null;
    okved?: string | null;
    /** Известные значения — DadataOrgType; в ответе может прийти и новое. */
    type?: string | null;
    branch_type?: DadataBranchType | null;
    name?: {
        full_with_opf?: string | null;
        short_with_opf?: string | null;
    } | null;
    opf?: { short?: string | null } | null;
    address?: DadataAddress | null;
    management?: { name?: string | null; post?: string | null } | null;
    fio?: {
        surname?: string | null;
        name?: string | null;
        patronymic?: string | null;
    } | null;
    state?: {
        status?: string | null;
        registration_date?: number | null;
    } | null;
}

export interface DadataBankData {
    bic: string;
    swift?: string | null;
    correspondent_account?: string | null;
    inn?: string | null;
    kpp?: string | null;
    registration_number?: string | null;
    name?: {
        payment?: string | null;
        short?: string | null;
        full?: string | null;
    } | null;
    address?: { value?: string | null } | null;
    state?: { status?: string | null } | null;
}

/** Тела запросов. */
export interface DadataFindPartyRequest {
    query: string;
    count?: number;
    kpp?: string;
    branch_type?: DadataBranchType;
    type?: DadataOrgType;
    status?: DadataOrgStatus[];
}

export interface DadataFindBankRequest {
    query: string;
    kpp?: string;
}

export interface DadataSuggestPartyRequest {
    query: string;
    count?: number;
    type?: DadataOrgType;
    status?: DadataOrgStatus[];
}
