import { summarySection } from '../summary-section.util';

describe('раздел сводки для Telegram', () => {
    it('пустой раздел не выводится', () => {
        expect(summarySection('Ошибки', [])).toEqual([]);
    });

    it('длинный список обрезается, но число — полное', () => {
        expect(
            summarySection('Ошибки', ['1', '2', '3', '4', '5', '6']),
        ).toEqual(['', 'Ошибки: 6', '• 1', '• 2', '• 3', '• 4', '…и ещё 2']);
    });
});
