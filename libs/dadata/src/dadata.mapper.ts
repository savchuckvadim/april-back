import {
    DADATA_BANK_STATUSES,
    DADATA_BRANCH_TYPES,
    DADATA_ORG_STATUSES,
    DADATA_ORG_TYPES,
    type DadataBankStatus,
    type DadataBranchType,
    type DadataOrgStatus,
    type DadataOrgType,
} from './dadata.constants';
import type {
    AddressParts,
    BankRequisites,
    OrganizationRequisites,
} from './dadata.domain';
import type {
    DadataAddressData,
    DadataBankData,
    DadataPartyData,
} from './dadata.types';

/** Пустую строку, null и не-строку приводим к null. */
const text = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
};

/** «тип» + «значение» одной строкой: «д» + «42» → «д 42»; нет значения — null. */
const typed = (
    type: string | null | undefined,
    value: string | null | undefined,
): string | null => {
    const main = text(value);
    if (!main) return null;
    const prefix = text(type);
    return prefix ? prefix + ' ' + main : main;
};

/** Разбор адреса; нет блока data или он пуст — undefined. */
export function mapAddressParts(
    data: DadataAddressData | null | undefined,
): AddressParts | undefined {
    if (typeof data !== 'object' || data === null) return undefined;
    const parts: AddressParts = {
        postalCode: text(data.postal_code),
        region: text(data.region_with_type),
        area: text(data.area_with_type),
        // у Москвы, СПб и Севастополя город совпадает с регионом: не дублируем
        city:
            text(data.city_with_type) === text(data.region_with_type)
                ? null
                : text(data.city_with_type),
        settlement: text(data.settlement_with_type),
        street: text(data.street_with_type),
        house: typed(data.house_type, data.house),
        block: typed(data.block_type, data.block),
        stead: typed(data.stead_type, data.stead),
        flat: typed(data.flat_type, data.flat),
        room: typed(data.room_type, data.room),
    };
    return Object.values(parts).some(part => part !== null) ? parts : undefined;
}

const withAddressParts = (
    data: DadataAddressData | null | undefined,
): { addressParts?: AddressParts } => {
    const addressParts = mapAddressParts(data);
    return addressParts ? { addressParts } : {};
};

/** Миллисекунды Unix → ISO-дата (YYYY-MM-DD). */
export function msToIsoDate(ms: number | null | undefined): string | null {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 10);
}

const oneOf = <T extends string>(
    values: Record<string, T>,
    value: string | null | undefined,
): T | null =>
    (Object.values(values) as string[]).includes(value ?? '')
        ? (value as T)
        : null;

export function mapParty(data: DadataPartyData): OrganizationRequisites {
    const isIndividual = data.type === DADATA_ORG_TYPES.individual;
    const managerName = text(data.management?.name);
    const person = data.fio
        ? {
              surname: text(data.fio.surname),
              name: text(data.fio.name),
              patronymic: text(data.fio.patronymic),
          }
        : null;
    return {
        type: oneOf<DadataOrgType>(DADATA_ORG_TYPES, data.type),
        branchType: oneOf<DadataBranchType>(
            DADATA_BRANCH_TYPES,
            data.branch_type,
        ),
        inn: data.inn,
        kpp: text(data.kpp),
        ogrn: text(data.ogrn),
        fullName: text(data.name?.full_with_opf),
        shortName: text(data.name?.short_with_opf),
        opf: text(data.opf?.short),
        address: text(data.address?.value),
        ...withAddressParts(data.address?.data),
        director:
            !isIndividual && managerName
                ? { name: managerName, post: text(data.management?.post) }
                : null,
        person: isIndividual ? person : null,
        registrationDate: msToIsoDate(
            data.state?.registration_date ?? data.ogrn_date,
        ),
        okpo: text(data.okpo),
        oktmo: text(data.oktmo),
        okved: text(data.okved),
        status: oneOf<DadataOrgStatus>(DADATA_ORG_STATUSES, data.state?.status),
    };
}

export function mapBank(data: DadataBankData): BankRequisites {
    return {
        bic: data.bic,
        name: text(data.name?.payment) ?? text(data.name?.full),
        shortName: text(data.name?.short),
        correspondentAccount: text(data.correspondent_account),
        address: text(data.address?.value),
        swift: text(data.swift),
        inn: text(data.inn),
        kpp: text(data.kpp),
        registrationNumber: text(data.registration_number),
        status: oneOf<DadataBankStatus>(
            DADATA_BANK_STATUSES,
            data.state?.status,
        ),
    };
}
