import { isPlaceholderPortal } from '../lib/placeholder-portal.util';

const row = (domain: string | null, member_id: string | null = null) => ({
    domain,
    member_id,
});

describe('isPlaceholderPortal', () => {
    it.each(['etalon', ' etalon ', 'эталон', 'test_1'])(
        '«%s» — заготовка',
        domain => {
            expect(isPlaceholderPortal(row(domain))).toBe(true);
        },
    );

    it.each([
        'company.bitrix24.ru',
        'https://company.bitrix24.ru/',
        'crm.company.ru',
        // Опечатка в адресе настоящего портала заготовкой его не делает.
        'company,bitrix24,ru',
        'company bitrix24',
        '',
        null,
    ])('«%s» — нет', domain => {
        expect(isPlaceholderPortal(row(domain))).toBe(false);
    });

    it('приложение ставили — не заготовка', () => {
        expect(isPlaceholderPortal(row('etalon', 'member'))).toBe(false);
    });
});
