import {
    appendOpHistoryLegacy,
    buildOpHistoryLegacyEntry,
    OP_HISTORY_LEGACY_LIMIT,
    opHistoryLegacyAuthor,
} from '../services/entity/op-history-legacy.util';

/**
 * Формат «ОП Текущей истории работы» старого приложения
 * (EventReportEntityHistoryService.php): запись, отказ, склейка, обрезка.
 */
describe('op_history в формате старого приложения', () => {
    it('обычная запись: дата (автор) - комментарий', () => {
        expect(
            buildOpHistoryLegacyEntry({
                date: '13.06.2025',
                author: 'Вадим Савчук',
                comment: 'Недозвон - трубку не берут',
                isFail: false,
            }),
        ).toBe('13.06.2025 (Вадим Савчук) - Недозвон - трубку не берут');
    });

    it('отказ помечается как резюме', () => {
        expect(
            buildOpHistoryLegacyEntry({
                date: '08.07.2024',
                author: 'Алексей Шаматов',
                comment: 'Есть система, отказ от демо',
                isFail: true,
            }),
        ).toBe(
            '08.07.2024 __ РЕЗЮМЕ __  (Алексей Шаматов) - Есть система, отказ от демо _________    ',
        );
    });

    it('пустая история начинается без разделителя', () => {
        expect(appendOpHistoryLegacy('', 'запись')).toBe('запись');
    });

    it('новая запись дописывается в конец через «  |  »', () => {
        expect(appendOpHistoryLegacy('старая', 'новая')).toBe(
            'старая  |  новая',
        );
    });

    it('сверх лимита срезается начало — самые старые записи', () => {
        const result = appendOpHistoryLegacy('АБВГД', 'новая', 8);
        expect(result).toBe('|  новая');
        expect(Array.from(result)).toHaveLength(8);
    });

    it('лимит по умолчанию — 4000 символов', () => {
        const previous = 'я'.repeat(OP_HISTORY_LEGACY_LIMIT);
        const result = appendOpHistoryLegacy(previous, 'новая');
        expect(Array.from(result)).toHaveLength(OP_HISTORY_LEGACY_LIMIT);
        expect(result.endsWith('  |  новая')).toBe(true);
    });

    it('срез не рвёт эмодзи пополам', () => {
        expect(appendOpHistoryLegacy('🔥🔥🔥', 'а', 7)).toBe('🔥  |  а');
    });

    it('автор — «Имя Фамилия», пустые части пропускаются', () => {
        expect(
            opHistoryLegacyAuthor({ NAME: ' Алексей ', LAST_NAME: 'Шаматов' }),
        ).toBe('Алексей Шаматов');
        expect(opHistoryLegacyAuthor({ NAME: 'Алексей' })).toBe('Алексей');
        expect(opHistoryLegacyAuthor(undefined)).toBe('');
    });
});
