import { ETimeZone } from '@lib/shared/lib/date';
import { deadlineText, toOpenTasks } from '../lib/open-tasks.util';

const TZ = ETimeZone.EUROPE_MOSCOW;

describe('открытые задачи компании', () => {
    it('первая — с ближайшим сроком, без срока — последняя', () => {
        const tasks = toOpenTasks(
            [
                { title: 'Без срока' },
                { title: 'Позже', deadline: '2026-06-20T10:00:00+03:00' },
                { title: 'Раньше', deadline: '2026-06-12T09:00:00+03:00' },
            ],
            TZ,
        );
        expect(tasks.map(({ title }) => title)).toEqual([
            'Раньше',
            'Позже',
            'Без срока',
        ]);
        expect(deadlineText(tasks[0])).toBe('12.06.2026 09:00');
    });

    it('нет задачи, срока или срок не разобрать — пустая дата', () => {
        const [task] = toOpenTasks([{ deadline: 'скоро' }], TZ);
        expect(task).toEqual({ title: '', deadline: null });
        expect(deadlineText(task)).toBe('');
        expect(deadlineText(undefined)).toBe('');
    });
});
