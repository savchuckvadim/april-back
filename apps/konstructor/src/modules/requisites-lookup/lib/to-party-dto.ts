import type { BankRequisites, OrganizationRequisites } from '@lib/dadata';
import {
    RequisitesBankDto,
    RequisitesPartyDto,
} from '../dto/requisites-party.dto';

/** Доменная запись библиотеки в плоское DTO ответа. */
export function toPartyDto(org: OrganizationRequisites): RequisitesPartyDto {
    const person = org.person;
    const personName = person
        ? [person.surname, person.name, person.patronymic]
              .filter(Boolean)
              .join(' ')
        : '';
    return {
        type: org.type,
        branchType: org.branchType,
        inn: org.inn,
        kpp: org.kpp,
        ogrn: org.ogrn,
        fullName: org.fullName,
        shortName: org.shortName,
        opf: org.opf,
        address: org.address,
        addressParts: org.addressParts ?? null,
        directorName: org.director?.name ?? null,
        directorPost: org.director?.post ?? null,
        personName: personName || null,
        okpo: org.okpo,
        oktmo: org.oktmo,
        okved: org.okved,
        status: org.status,
        registrationDate: org.registrationDate,
    };
}

export function toBankDto(bank: BankRequisites): RequisitesBankDto {
    return { ...bank };
}
