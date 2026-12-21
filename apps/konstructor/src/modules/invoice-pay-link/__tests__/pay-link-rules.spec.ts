import 'reflect-metadata';
import { INVOICE_STATUS } from '@app/konstructor/modules/konstructor-invoice';
import {
    checkPayLinkEligibility,
    describePayment,
    payableAmount,
} from '../lib/pay-link-eligibility';
import { PAY_LINK_ERROR_CODES } from '../lib/pay-link.const';
import {
    DEFAULT_PAY_SITE_KEYS,
    parseSiteKeyOverrides,
    resolveSiteKey,
} from '../lib/pay-site-keys';
import { payInvoice } from './pay-invoice.fixture';

describe('карта организаций сервера оплат', () => {
    it.each([
        ['2629006843', 'april'],
        ['1515906172', 'kavkaz'],
        ['262900156801', 'ip'],
    ])('ИНН %s даёт %s', (inn, key) => {
        expect(resolveSiteKey(inn)).toBe(key);
        expect(DEFAULT_PAY_SITE_KEYS[inn]).toBe(key);
    });

    it('чужой ИНН и пустое значение не сопоставляются', () => {
        expect(resolveSiteKey('7707083893')).toBeUndefined();
        expect(resolveSiteKey(null)).toBeUndefined();
        expect(resolveSiteKey('  ')).toBeUndefined();
    });

    it('переопределение из настройки дополняет карту и перекрывает совпавший ИНН', () => {
        const overrides = parseSiteKeyOverrides(
            JSON.stringify({ '7707083893': 'ip', '2629006843': 'kavkaz' }),
        );
        expect(resolveSiteKey('7707083893', overrides)).toBe('ip');
        expect(resolveSiteKey('2629006843', overrides)).toBe('kavkaz');
        expect(resolveSiteKey('1515906172', overrides)).toBe('kavkaz');
    });

    it.each([
        ['пусто', ''],
        ['битый JSON', '{oops'],
        ['массив', '[1,2]'],
        ['не строка', 42],
        ['null', null],
    ])('%s: переопределения нет', (_name, raw) => {
        expect(parseSiteKeyOverrides(raw)).toEqual({});
    });

    it('записи с чужим кодом организации и ИНН не из цифр пропускаются', () => {
        expect(
            parseSiteKeyOverrides(
                JSON.stringify({
                    '7707083893': 'moscow',
                    abc: 'april',
                    '12345': 'april',
                    '7707083894': 'april',
                }),
            ),
        ).toEqual({ '7707083894': 'april' });
    });
});

describe('сумма к оплате', () => {
    it('выданный счёт: вся сумма', () => {
        expect(payableAmount(payInvoice())).toBe(45000);
    });

    it('частично оплаченный: остаток после оплат 1С', () => {
        expect(
            payableAmount(
                payInvoice({
                    status: INVOICE_STATUS.partial,
                    paidSum: 15000.1,
                }),
            ),
        ).toBe(29999.9);
    });

    it('частично оплаченный без суммы оплат: вся сумма', () => {
        expect(
            payableAmount(
                payInvoice({ status: INVOICE_STATUS.partial, paidSum: null }),
            ),
        ).toBe(45000);
    });
});

describe('описание платежа', () => {
    it('номер и дата выдачи в формате ДД.ММ.ГГГГ', () => {
        expect(describePayment(payInvoice())).toBe(
            'Оплата по счёту № 112-551 от 16.12.2026',
        );
    });

    it('день и месяц с ведущим нулём', () => {
        expect(
            describePayment(
                payInvoice({ issuedAt: new Date('2027-01-05T00:00:00Z') }),
            ),
        ).toBe('Оплата по счёту № 112-551 от 05.01.2027');
    });
});

describe('когда ссылка на оплату доступна', () => {
    it('физлицо, выдан, текущая версия, поставщик в карте', () => {
        expect(checkPayLinkEligibility(payInvoice())).toEqual({
            ok: true,
            siteKey: 'april',
            amount: 45000,
        });
    });

    it('частично оплаченный: доступна на остаток', () => {
        expect(
            checkPayLinkEligibility(
                payInvoice({
                    status: INVOICE_STATUS.partial,
                    paidSum: 5000,
                    providerInn: '1515906172',
                }),
            ),
        ).toEqual({ ok: true, siteKey: 'kavkaz', amount: 40000 });
    });

    it.each([
        [
            'организация',
            { clientType: 'org' },
            PAY_LINK_ERROR_CODES.notIndividual,
        ],
        ['ИП', { clientType: 'ip' }, PAY_LINK_ERROR_CODES.notIndividual],
        [
            'адвокат',
            { clientType: 'advokat' },
            PAY_LINK_ERROR_CODES.notIndividual,
        ],
        [
            'тип не задан',
            { clientType: null },
            PAY_LINK_ERROR_CODES.notIndividual,
        ],
        [
            'оплачен',
            { status: INVOICE_STATUS.paid },
            PAY_LINK_ERROR_CODES.statusNotAllowed,
        ],
        [
            'аннулирован',
            { status: INVOICE_STATUS.cancelled },
            PAY_LINK_ERROR_CODES.statusNotAllowed,
        ],
        [
            'заменён новой версией',
            { supersededAt: new Date('2026-12-17T00:00:00Z') },
            PAY_LINK_ERROR_CODES.superseded,
        ],
        [
            'поставщик не в карте',
            { providerInn: '7707083893' },
            PAY_LINK_ERROR_CODES.providerUnknown,
        ],
        [
            'поставщик без ИНН',
            { providerInn: null },
            PAY_LINK_ERROR_CODES.providerUnknown,
        ],
        [
            'остаток нулевой',
            { status: INVOICE_STATUS.partial, paidSum: 45000 },
            PAY_LINK_ERROR_CODES.nothingToPay,
        ],
    ])('отказ: %s', (_name, patch, code) => {
        expect(checkPayLinkEligibility(payInvoice(patch))).toEqual({
            ok: false,
            code,
        });
    });

    it('поставщика из своей карты портала принимает', () => {
        expect(
            checkPayLinkEligibility(payInvoice({ providerInn: '7707083894' }), {
                '7707083894': 'ip',
            }),
        ).toMatchObject({ ok: true, siteKey: 'ip' });
    });
});
