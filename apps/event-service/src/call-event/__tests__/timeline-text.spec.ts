import { buildTimelineText } from '../lib/timeline-text';
import { CallingResultStatus } from '../types/calling-event.enum';
import { callingEventDto, currentTask } from './helpers/call-event.fixture';
import { eventContext } from './helpers/service-portal.fixture';

const textOf = (...args: Parameters<typeof callingEventDto>) =>
    buildTimelineText(eventContext(callingEventDto(...args)));

const noresult = { resultStatus: CallingResultStatus.noresult };

describe('комментарий в таймлайн по отчёту', () => {
    it('что сделано, что дальше и комментарий менеджера', () => {
        expect(textOf()).toBe(
            [
                '🗂 Итог коммуникации — 28.12.2026 15:04',
                '',
                '🎓 Проведено обучение',
                '🖥️ Запланирована презентация — 📅 30.12.2026 11:00',
                '',
                '💬 Комментарий менеджера:',
                'Показали новый поиск',
            ].join('\n'),
        );
    });

    it('перенос и несостоявшийся звонок', () => {
        expect(textOf({ report: noresult })).toContain(
            '↪️ Перенос: Обучение → 📅 30.12.2026 11:00',
        );
        const failed = textOf({ report: noresult, plan: { isActive: false } });
        expect(failed).toContain('❌ Не состоялся: Обучение');
        expect(failed).not.toContain('📅');
    });

    it('тип без своей формулировки — звонок с названием типа', () => {
        expect(
            textOf({
                currentTask: currentTask({ eventType: 'info', type: 'Инфо' }),
            }),
        ).toContain('📞 Выполнен звонок: Инфо');
    });

    it('спонтанные события — в столбик', () => {
        const text = textOf({
            currentTask: null,
            plan: { isActive: false },
            report: {
                description: '',
                spontaneous: [
                    { code: 'info', name: 'Инфоповод' },
                    { code: 'edu', name: 'Обучение' },
                ],
            },
        });
        expect(text).toBe(
            [
                '🗂 Итог коммуникации — 28.12.2026 15:04',
                '',
                '⚡ Спонтанно:',
                '— Инфоповод',
                '— Обучение',
            ].join('\n'),
        );
    });

    it('угловые скобки из комментария не ломают разметку', () => {
        expect(textOf({ report: { description: 'цена <100>' } })).toContain(
            'цена 100',
        );
    });

    it('писать нечего — комментария нет', () => {
        expect(
            textOf({ currentTask: null, plan: { isActive: false } }),
        ).toBeNull();
    });
});
