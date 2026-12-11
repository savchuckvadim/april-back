import {
    DADATA_BANK_STATUSES,
    DADATA_BRANCH_TYPES,
    DADATA_ORG_STATUSES,
    DADATA_ORG_TYPES,
    type DadataBankStatus,
    type DadataBranchType,
    type DadataOrgStatus,
} from './dadata.constants';
import type { BankRequisites, OrganizationRequisites } from './dadata.domain';
import type { DadataBankData, DadataPartyData } from './dadata.types';

/** Пустую строку и null приводим к null. */
const text = (value: string | null | undefined): string | null => {
    const trimmed = (value ?? '').trim();
    return trimmed === '' ? null : trimmed;
};

/** Миллисекунды Unix → ISO-дата (YYYY-MM-DD). */
export function msToIsoDate(ms: number | null | undefined): string | null {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
    return new Date(ms).toISOString().slice(0, 10);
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
        type: data.type,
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
        status: oneOf<DadataBankStatus>(
            DADATA_BANK_STATUSES,
            data.state?.status,
        ),
    };
}
