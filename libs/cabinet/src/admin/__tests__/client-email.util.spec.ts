import { normalizeClientEmail } from '../client-email.util';

describe('email организации-клиента', () => {
    it('без пробелов по краям и в нижнем регистре', () => {
        expect(normalizeClientEmail(' Director@Alfa.RU ')).toBe(
            'director@alfa.ru',
        );
    });

    it.each([[null], [undefined], [''], ['   ']])(
        'пусто (%s) — без email',
        email => {
            expect(normalizeClientEmail(email)).toBeNull();
        },
    );
});
