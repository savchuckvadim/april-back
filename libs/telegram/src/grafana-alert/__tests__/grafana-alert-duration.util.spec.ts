import { formatGrafanaAlertDuration } from '../grafana-alert-duration.util';

describe('formatGrafanaAlertDuration', () => {
    const start = '2026-12-13T15:00:00Z';

    it('секунды, минуты с секундами, часы с минутами', () => {
        expect(formatGrafanaAlertDuration(start, '2026-12-13T15:00:12Z')).toBe(
            '~12 с',
        );
        expect(formatGrafanaAlertDuration(start, '2026-12-13T15:03:05Z')).toBe(
            '~3 мин 5 с',
        );
        expect(formatGrafanaAlertDuration(start, '2026-12-13T17:04:59Z')).toBe(
            '~2 ч 4 мин',
        );
    });

    it('округляет до секунды', () => {
        expect(
            formatGrafanaAlertDuration(start, '2026-12-13T15:00:09.6Z'),
        ).toBe('~10 с');
    });

    it('нет времени, неверное время или конец раньше начала — null', () => {
        expect(formatGrafanaAlertDuration(undefined, start)).toBeNull();
        expect(formatGrafanaAlertDuration(start, undefined)).toBeNull();
        expect(formatGrafanaAlertDuration(start, 'вчера')).toBeNull();
        expect(
            formatGrafanaAlertDuration(start, '0001-01-01T00:00:00Z'),
        ).toBeNull();
    });
});
