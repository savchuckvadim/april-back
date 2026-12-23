import { BitrixOperatingResetBook } from '../bitrix-operating-reset.book';

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = 1_800_000_000_000;

describe('BitrixOperatingResetBook — когда метод портала выйдет из окна лимита', () => {
    it('помнит сброс метода портала, пока он впереди', () => {
        const book = new BitrixOperatingResetBook();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60_000);

        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW)).toBe(NOW + 60_000);
    });

    it('другой метод и другой портал — не знает', () => {
        const book = new BitrixOperatingResetBook();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60_000);

        expect(book.upcoming(DOMAIN, 'tasks.task.list', NOW)).toBeNull();
        expect(
            book.upcoming('gsr.bitrix24.ru', 'crm.item.list', NOW),
        ).toBeNull();
    });

    it('прошедший сброс — неизвестен и забывается', () => {
        const book = new BitrixOperatingResetBook();
        book.remember(DOMAIN, 'crm.item.list', NOW);

        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW)).toBeNull();
        // Запись удалена: даже «раньше» её уже нет.
        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW - 1_000)).toBeNull();
    });

    it('свежий ответ перезаписывает прежний сброс', () => {
        const book = new BitrixOperatingResetBook();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60_000);
        book.remember(DOMAIN, 'crm.item.list', NOW + 90_000);

        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW)).toBe(NOW + 90_000);
    });

    it('размер ограничен: уходит самая давняя запись, обновлённая остаётся', () => {
        const book = new BitrixOperatingResetBook(2);
        book.remember(DOMAIN, 'a.list', NOW + 1_000);
        book.remember(DOMAIN, 'b.list', NOW + 1_000);
        // a обновлена — теперь самая давняя b.
        book.remember(DOMAIN, 'a.list', NOW + 2_000);
        book.remember(DOMAIN, 'c.list', NOW + 1_000);

        expect(book.upcoming(DOMAIN, 'a.list', NOW)).toBe(NOW + 2_000);
        expect(book.upcoming(DOMAIN, 'b.list', NOW)).toBeNull();
        expect(book.upcoming(DOMAIN, 'c.list', NOW)).toBe(NOW + 1_000);
    });
});
