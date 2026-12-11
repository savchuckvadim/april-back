import { mapBank, mapParty, msToIsoDate } from '../dadata.mapper';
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
