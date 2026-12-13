import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
    describeOnecError,
    describeOnecPayment,
    describeOnecRequest,
    describeOnecResponse,
    onecErrorStatus,
    onecTelegram,
} from '../lib/onec-trace';

describe('журнал обмена с 1С', () => {
    it('флаг Telegram и домен в метаданных', () => {
        expect(onecTelegram('april-garant.bitrix24.ru')).toEqual({
            telegram: true,
            domain: 'april-garant.bitrix24.ru',
            onec: true,
        });
    });

    it('платёж: сумма, ИНН, номера счетов и назначение', () => {
        const text = describeOnecPayment({
            paymentId: 'p-1',
            status: 'paid',
            number: '245',
            date: '2026-12-13',
            inn: '262900156801',
            sum: 50432,
            purpose: 'Оплата по счёту № 112-6813',
            orgInn: '2629006843',
            invoices: [{ number: '112-6813' }],
        });
        expect(text).toContain('платёж p-1 (paid)');
        expect(text).toContain('ИНН плательщика 262900156801');
        expect(text).toContain('счета 1С: 112-6813');
        expect(text).toContain('«Оплата по счёту № 112-6813»');
    });

    it('запрос: POST платежа — платёж, GET — фильтр', () => {
        expect(
            describeOnecRequest(
                'POST',
                { paymentId: 'p-1', status: 'paid', sum: 1 },
                {},
                {},
            ),
        ).toContain('платёж p-1');
        expect(
            describeOnecRequest('GET', undefined, { state: 'unmatched' }, {}),
        ).toBe('фильтр {"state":"unmatched"}');
        expect(describeOnecRequest('GET', undefined, {}, {})).toBe(
            'без параметров',
        );
    });

    it('ответ: операция и страница списка с разбивкой по состояниям', () => {
        expect(
            describeOnecResponse({
                operationId: 'op-1',
                state: 'matched',
                matchType: 'number',
                invoice: { number: '112-6813', dealId: 37898 },
                error: null,
            }),
        ).toBe(
            'операция op-1, state matched, найдена по number, счёт № 112-6813, сделка 37898',
        );
        expect(
            describeOnecResponse({
                items: [
                    { state: 'matched' },
                    { state: 'matched' },
                    { state: 'unmatched' },
                ],
                total: 3,
                page: 1,
                pages: 1,
            }),
        ).toBe('3 из 3, стр. 1/1 (matched 2, unmatched 1)');
    });

    it('отказ: поля проверки тела и HTTP-код', () => {
        const invalid = new BadRequestException([
            'sum must be a number',
            'paymentId should not be empty',
        ]);
        expect(describeOnecError(invalid)).toBe(
            'sum must be a number; paymentId should not be empty',
        );
        expect(onecErrorStatus(invalid)).toBe(400);
        expect(onecErrorStatus(new NotFoundException('нет'))).toBe(404);
        expect(onecErrorStatus(new Error('сбой'))).toBe(500);
    });
});
