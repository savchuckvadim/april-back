import { Logger } from '@nestjs/common';
import type { VendorSettingsReader } from '@lib/vendor-settings';
import { CallScanSettingsService } from '../call-scan-settings.service';
import { callScanSettingsOf } from '../call-scan-settings.util';

describe('callScanSettingsOf', () => {
    it('ничего не задано — «все звонки» выключено, выдержка 10 минут, тревога «звонков нет» — 4 часа', () => {
        expect(callScanSettingsOf({})).toEqual({
            clientCardMode: 'off',
            settleMinutes: 10,
            silenceAlertHours: 4,
        });
    });

    it('значения из админки', () => {
        expect(
            callScanSettingsOf({
                CALL_SCAN_CLIENT_CARD_MODE: ' on ',
                CALL_SCAN_SETTLE_MINUTES: '25',
                CALL_SCAN_SILENCE_ALERT_HOURS: '6',
            }),
        ).toEqual({
            clientCardMode: 'on',
            settleMinutes: 25,
            silenceAlertHours: 6,
        });
    });

    it('ноль минут — выдержка выключена, это не «не задано»', () => {
        expect(
            callScanSettingsOf({ CALL_SCAN_SETTLE_MINUTES: '0' }).settleMinutes,
        ).toBe(0);
    });

    it('тревога «звонков нет»: 0 — выключена, вне диапазона — граница, мусор — по умолчанию', () => {
        const hours = (raw: string) =>
            callScanSettingsOf({ CALL_SCAN_SILENCE_ALERT_HOURS: raw })
                .silenceAlertHours;
        expect(hours('0')).toBe(0);
        expect(hours('100')).toBe(24);
        expect(hours('много')).toBe(4);
    });

    it('мусор вместо режима и числа — значения по умолчанию, число вне диапазона — граница', () => {
        expect(
            callScanSettingsOf({
                CALL_SCAN_CLIENT_CARD_MODE: 'включить',
                CALL_SCAN_SETTLE_MINUTES: 'скоро',
            }),
        ).toEqual({
            clientCardMode: 'off',
            settleMinutes: 10,
            silenceAlertHours: 4,
        });
        expect(
            callScanSettingsOf({ CALL_SCAN_SETTLE_MINUTES: '500' })
                .settleMinutes,
        ).toBe(60);
    });
});

describe('CallScanSettingsService', () => {
    const config = { get: jest.fn() };

    it('читает все настройки одним обращением к читателю настроек вендора', async () => {
        const getMany = jest.fn().mockResolvedValue({
            CALL_SCAN_CLIENT_CARD_MODE: 'on',
            CALL_SCAN_SETTLE_MINUTES: '5',
        });
        const reader: VendorSettingsReader = { get: jest.fn(), getMany };
        const service = new CallScanSettingsService(config as never, reader);
        await expect(service.read()).resolves.toEqual({
            clientCardMode: 'on',
            settleMinutes: 5,
            silenceAlertHours: 4,
        });
        expect(getMany).toHaveBeenCalledTimes(1);
        expect(getMany).toHaveBeenCalledWith([
            'CALL_SCAN_CLIENT_CARD_MODE',
            'CALL_SCAN_SETTLE_MINUTES',
            'CALL_SCAN_SILENCE_ALERT_HOURS',
        ]);
    });

    it('без читателя настроек — запасной путь через env', async () => {
        config.get.mockImplementation((key: string) =>
            key === 'CALL_SCAN_SETTLE_MINUTES' ? '3' : undefined,
        );
        const service = new CallScanSettingsService(config as never);
        await expect(service.read()).resolves.toEqual({
            clientCardMode: 'off',
            settleMinutes: 3,
            silenceAlertHours: 4,
        });
    });

    it('сбой чтения не останавливает скан — значения по умолчанию и предупреждение', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const reader: VendorSettingsReader = {
            get: jest.fn(),
            getMany: jest.fn().mockRejectedValue(new Error('db down')),
        };
        const service = new CallScanSettingsService(config as never, reader);
        await expect(service.read()).resolves.toEqual({
            clientCardMode: 'off',
            settleMinutes: 10,
            silenceAlertHours: 4,
        });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
        warn.mockRestore();
    });
});
