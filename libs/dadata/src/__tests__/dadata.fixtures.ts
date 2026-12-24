import type { DadataBankData, DadataPartyData } from '../dadata.types';

/** Форма ответа — из документации dadata.ru/api/find-party и find-bank. */
export const LEGAL_PARTY: DadataPartyData = {
    inn: '7719402047',
    kpp: '772301001',
    ogrn: '1157746078984',
    ogrn_date: 1423094400000,
    okpo: '27539247',
    oktmo: '45393000000',
    okved: '72.19',
    type: 'LEGAL',
    branch_type: 'MAIN',
    name: {
        full_with_opf: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "МОТОРИКА"',
        short_with_opf: 'ООО "МОТОРИКА"',
    },
    opf: { short: 'ООО' },
    address: {
        value: 'г Москва, Волгоградский пр-кт, д 42 к 5, помещ 1Н',
        data: {
            postal_code: '109316',
            region_with_type: 'г Москва',
            area_with_type: null,
            city_with_type: 'г Москва',
            settlement_with_type: null,
            street_with_type: 'Волгоградский пр-кт',
            house_type: 'д',
            house: '42',
            block_type: 'к',
            block: '5',
            flat_type: 'помещ',
            flat: '1Н',
        },
    },
    management: {
        name: 'Давидюк Андрей Павлович',
        post: 'ГЕНЕРАЛЬНЫЙ ДИРЕКТОР',
    },
    state: { status: 'ACTIVE', registration_date: 1423094400000 },
};

export const INDIVIDUAL_PARTY: DadataPartyData = {
    inn: '784806113663',
    kpp: null,
    ogrn: '304784813100011',
    type: 'INDIVIDUAL',
    branch_type: null,
    name: {
        full_with_opf: 'Индивидуальный предприниматель Иванов Иван Иванович',
        short_with_opf: 'ИП Иванов Иван Иванович',
    },
    opf: { short: 'ИП' },
    address: { value: 'г Санкт-Петербург' },
    management: null,
    fio: { surname: 'Иванов', name: 'Иван', patronymic: 'Иванович' },
    state: { status: 'LIQUIDATED', registration_date: 1087430400000 },
};

export const BANK: DadataBankData = {
    bic: '044525225',
    swift: 'SABRRUMM',
    correspondent_account: '30101810400000000225',
    inn: '7707083893',
    kpp: '773601001',
    registration_number: '1481',
    name: { payment: 'ПАО СБЕРБАНК', full: null, short: 'ПАО Сбербанк' },
    address: { value: 'г Москва, ул Вавилова, д 19' },
    state: { status: 'ACTIVE' },
};
