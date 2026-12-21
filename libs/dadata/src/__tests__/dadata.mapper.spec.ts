import {
    mapAddressParts,
    mapBank,
    mapParty,
    msToIsoDate,
} from '../dadata.mapper';
import { BANK, INDIVIDUAL_PARTY, LEGAL_PARTY } from './dadata.fixtures';

describe('mapParty', () => {
    it('юрлицо: реквизиты, руководитель, дата, статус', () => {
        const result = mapParty(LEGAL_PARTY);
        expect(result).toMatchObject({
            type: 'LEGAL',
            branchType: 'MAIN',
            inn: '7719402047',
            kpp: '772301001',
            ogrn: '1157746078984',
            shortName: 'ООО "МОТОРИКА"',
            opf: 'ООО',
            okpo: '27539247',
            oktmo: '45393000000',
            okved: '72.19',
            registrationDate: '2015-02-05',
            status: 'ACTIVE',
            person: null,
            director: {
                name: 'Давидюк Андрей Павлович',
                post: 'ГЕНЕРАЛЬНЫЙ ДИРЕКТОР',
            },
        });
        expect(result.fullName).toContain('МОТОРИКА');
        expect(result.address).toContain('Волгоградский');
    });

    it('адрес разобран по частям: типы склеены со значениями', () => {
        expect(mapParty(LEGAL_PARTY).addressParts).toEqual({
            postalCode: '109316',
            region: 'г Москва',
            area: null,
            city: null,
            settlement: null,
            street: 'Волгоградский пр-кт',
            house: 'д 42',
            block: 'к 5',
            flat: 'помещ 1Н',
            stead: null,
            room: null,
        });
        expect(mapParty(LEGAL_PARTY).address).toContain('Волгоградский');
    });

    it('нет разбора адреса или он пустой — addressParts не задан', () => {
        expect(mapParty(INDIVIDUAL_PARTY).addressParts).toBeUndefined();
        const empty = {
            ...LEGAL_PARTY,
            address: { value: 'x', data: { postal_code: ' ' } },
        };
        expect(mapParty(empty).addressParts).toBeUndefined();
        expect(mapParty(empty).address).toBe('x');
    });

    it('Москва: город совпадает с регионом — city null, регион остаётся', () => {
        const parts = mapAddressParts({
            region_with_type: 'г Москва',
            city_with_type: 'г Москва',
            street_with_type: 'ул Тверская',
            house_type: 'д',
            house: '1',
        });
        expect(parts?.region).toBe('г Москва');
        expect(parts?.city).toBeNull();
        const spb = mapAddressParts({
            region_with_type: 'г Санкт-Петербург',
            city_with_type: 'г Санкт-Петербург',
        });
        expect(spb?.city).toBeNull();
        const oblast = mapAddressParts({
            region_with_type: 'Московская обл',
            city_with_type: 'г Химки',
        });
        expect(oblast?.city).toBe('г Химки');
    });

    it('участок и комната собираются с типом', () => {
        const parts = mapAddressParts({
            stead_type: 'уч',
            stead: '5',
            room_type: 'ком',
            room: '3',
        });
        expect(parts?.stead).toBe('уч 5');
        expect(parts?.room).toBe('ком 3');
    });

    it('дом без типа — только значение; тип без значения — null', () => {
        const parts = mapAddressParts({ house: '7', block_type: 'стр' });
        expect(parts?.house).toBe('7');
        expect(parts?.block).toBeNull();
    });

    it('ИП: ФИО без руководителя, КПП null', () => {
        const result = mapParty(INDIVIDUAL_PARTY);
        expect(result.director).toBeNull();
        expect(result.kpp).toBeNull();
        expect(result.branchType).toBeNull();
        expect(result.person).toEqual({
            surname: 'Иванов',
            name: 'Иван',
            patronymic: 'Иванович',
        });
        expect(result.status).toBe('LIQUIDATED');
    });

    it('неизвестный статус и пустые строки дают null', () => {
        const result = mapParty({
            ...LEGAL_PARTY,
            kpp: '  ',
            okpo: '',
            state: { status: 'WEIRD', registration_date: null },
            ogrn_date: null,
        });
        expect(result.status).toBeNull();
        expect(result.kpp).toBeNull();
        expect(result.okpo).toBeNull();
        expect(result.registrationDate).toBeNull();
    });

    it('минимальный ответ без вложенных объектов не падает', () => {
        const result = mapParty({ inn: '7707083893', type: 'LEGAL' });
        expect(result.fullName).toBeNull();
        expect(result.director).toBeNull();
        expect(result.address).toBeNull();
    });
});

describe('минимальные и необычные записи', () => {
    it('{inn, type} маппится с null-полями и без addressParts', () => {
        const result = mapParty({ inn: '7707083893', type: 'LEGAL' });
        expect(result).toMatchObject({
            inn: '7707083893',
            type: 'LEGAL',
            branchType: null,
            kpp: null,
            ogrn: null,
            fullName: null,
            shortName: null,
            opf: null,
            address: null,
            director: null,
            person: null,
            registrationDate: null,
            okpo: null,
            oktmo: null,
            okved: null,
            status: null,
        });
        expect(result.addressParts).toBeUndefined();
    });

    it('филиал без ОГРН: BRANCH, КПП есть, ОГРН null', () => {
        const result = mapParty({
            inn: '7707083893',
            type: 'LEGAL',
            kpp: '770701001',
            branch_type: 'BRANCH',
        });
        expect(result.branchType).toBe('BRANCH');
        expect(result.kpp).toBe('770701001');
        expect(result.ogrn).toBeNull();
    });

    it('ИП с адресом только до города', () => {
        const result = mapParty({
            ...INDIVIDUAL_PARTY,
            address: {
                value: 'г Казань',
                data: {
                    region_with_type: 'Респ Татарстан',
                    city_with_type: 'г Казань',
                },
            },
        });
        expect(result.addressParts).toMatchObject({
            region: 'Респ Татарстан',
            city: 'г Казань',
            street: null,
            house: null,
        });
    });

    it('невозможная дата (1e20 мс) — null, а не RangeError', () => {
        expect(msToIsoDate(1e20)).toBeNull();
        expect(msToIsoDate(8.64e15 + 1)).toBeNull();
        expect(() =>
            mapParty({
                ...LEGAL_PARTY,
                state: { registration_date: 1e20 },
                ogrn_date: null,
            }),
        ).not.toThrow();
    });
});

describe('mapBank', () => {
    it('банк: БИК, названия, корр. счёт, адрес', () => {
        expect(mapBank(BANK)).toEqual({
            bic: '044525225',
            name: 'ПАО СБЕРБАНК',
            shortName: 'ПАО Сбербанк',
            correspondentAccount: '30101810400000000225',
            address: 'г Москва, ул Вавилова, д 19',
            swift: 'SABRRUMM',
            inn: '7707083893',
            kpp: '773601001',
            registrationNumber: '1481',
            status: 'ACTIVE',
        });
    });

    it('без payment-названия берёт полное', () => {
        const result = mapBank({
            bic: '044525225',
            name: { payment: null, full: 'Полное', short: null },
        });
        expect(result.name).toBe('Полное');
        expect(result.status).toBeNull();
    });
});

describe('msToIsoDate', () => {
    it('миллисекунды в ISO-дату; мусор — null', () => {
        expect(msToIsoDate(0)).toBe('1970-01-01');
        expect(msToIsoDate(null)).toBeNull();
        expect(msToIsoDate(Number.NaN)).toBeNull();
    });
});
