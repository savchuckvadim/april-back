import { Logger } from '@nestjs/common';
import { ETimeZone } from '@lib/shared/lib/date';
import type { PortalWorkingHours } from '../../../shared/working-hours/working-hours.model';
import { CallSilenceAlertService } from '../call-silence-alert.service';

/** График портала: пн–пт 9:00–18:00 (тревога сужает его до 10:00–18:00). */
const PORTAL: PortalWorkingHours = {
    startHour: 9,
    endHour: 18,
    weekHolidays: [0, 6],
    yearHolidays: new Set(),
    source: 'portal',
};
const DOMAIN = 'gsr.bitrix24.ru';

/** Момент по Москве: 30.11.2026 — понедельник. */
const msk = (iso: string): Date => new Date(`${iso}+03:00`);
const NOW = msk('2026-11-30T15:00:00');
const WINDOW_START = msk('2026-11-29T14:00:00').toISOString();

const call = (iso: string) => ({
    CALL_ID: `c_${iso}`,
    CALL_START_DATE: `${iso}+03:00`,
});

const make = (options: { workingFails?: boolean; taken?: boolean } = {}) => {
    const set = jest.fn().mockResolvedValue(options.taken ? null : 'OK');
    const resolve = options.workingFails
        ? jest.fn().mockRejectedValue(new Error('calendar down'))
        : jest.fn().mockResolvedValue({
              hours: PORTAL,
              timezone: ETimeZone.EUROPE_MOSCOW,
          });
    const service = new CallSilenceAlertService(
        { resolve } as never,
        { getClient: () => ({ set }) } as never,
    );
    return { service, set, resolve };
};

const input = (
    rows: { CALL_ID: string; CALL_START_DATE: string }[],
    overrides = {},
) => ({
    domain: DOMAIN,
    rows: rows as never,
    windowStartIso: WINDOW_START,
    hours: 4,
    truncated: false,
    ...overrides,
});

/** Предупреждения, ушедшие в Telegram. */
const telegramMessages = (warn: jest.SpyInstance): string[] =>
    (warn.mock.calls as unknown[][])
        .filter(
            call =>
                (call[1] as { telegram?: boolean } | undefined)?.telegram ===
                true,
        )
        .map(call => String(call[0]));

describe('CallSilenceAlertService', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('в рабочее время последний звонок давно — одно сообщение в Telegram с временем последнего звонка', async () => {
        const { service } = make();
        await expect(
            service.check(input([call('2026-11-30T09:30:00')]), NOW),
        ).resolves.toBe(true);
        expect(telegramMessages(warn)).toEqual([
            'На портале gsr.bitrix24.ru с 09:30 нет новых звонков сотрудников отдела продаж — проверьте телефонию и список сотрудников.',
        ]);
    });

    it('звонки были недавно — тревоги нет, Redis не трогается', async () => {
        const { service, set } = make();
        await expect(
            service.check(input([call('2026-11-30T14:10:00')]), NOW),
        ).resolves.toBe(false);
        expect(set).not.toHaveBeenCalled();
        expect(telegramMessages(warn)).toEqual([]);
    });

    it('не больше одного сообщения на портал в сутки: отметка «сегодня сообщали» ставится атомарно (NX) и живёт сутки с запасом', async () => {
        const { service, set } = make();
        await service.check(input([call('2026-11-30T09:30:00')]), NOW);
        expect(set).toHaveBeenCalledWith(
            'call-scan:silence-alert:gsr.bitrix24.ru:2026-11-30',
            '1',
            'EX',
            26 * 3600,
            'NX',
        );
    });

    it('сегодня уже сообщали — повторного сообщения нет', async () => {
        const { service } = make({ taken: true });
        await expect(
            service.check(input([call('2026-11-30T09:30:00')]), NOW),
        ).resolves.toBe(false);
        expect(telegramMessages(warn)).toEqual([]);
    });

    it('ночью и в выходные — тишина: запросов к Redis нет', async () => {
        const { service, set } = make();
        await service.check(
            input([call('2026-11-27T12:00:00')]),
            msk('2026-11-30T22:30:00'),
        );
        await service.check(
            input([call('2026-11-26T12:00:00')]),
            msk('2026-11-28T14:00:00'),
        );
        expect(set).not.toHaveBeenCalled();
        expect(telegramMessages(warn)).toEqual([]);
    });

    it('порог 0 — тревога выключена, график портала не читается', async () => {
        const { service, resolve } = make();
        await expect(service.check(input([], { hours: 0 }), NOW)).resolves.toBe(
            false,
        );
        expect(resolve).not.toHaveBeenCalled();
    });

    it('выборка неполная (упёрлись в лимит) — последнего звонка не знаем, не тревожим', async () => {
        const { service, resolve } = make();
        await expect(
            service.check(input([], { truncated: true }), NOW),
        ).resolves.toBe(false);
        expect(resolve).not.toHaveBeenCalled();
    });

    it('в выборке вообще нет звонков — тишина от начала окна, время в сообщении с датой', async () => {
        const { service } = make();
        await service.check(input([]), NOW);
        expect(telegramMessages(warn)[0]).toContain(
            'с 29.11 14:00 нет новых звонков',
        );
    });

    it('сбой чтения графика — предупреждение в журнал, исключения нет, сообщения нет', async () => {
        const { service } = make({ workingFails: true });
        await expect(
            service.check(input([call('2026-11-30T09:30:00')]), NOW),
        ).resolves.toBe(false);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('calendar down'),
        );
        expect(telegramMessages(warn)).toEqual([]);
    });
});
