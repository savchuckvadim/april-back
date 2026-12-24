import { RequestMethod } from '@nestjs/common';
import {
    HTTP_CODE_METADATA,
    METHOD_METADATA,
    PATH_METADATA,
} from '@nestjs/common/constants';
import type {
    AprilConnectHealthClient,
    AprilConnectHealthReport,
} from '@lib/april-connect';
import type { VendorSettingsService } from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import {
    AprilConnectHealthReportDto,
    AprilConnectReadyCheckDto,
} from '../dto/vendor-april-connect-health.dto';
import type { VendorTelegramBotTestService } from '../services/vendor-telegram-bot-test.service';
import type { VendorTelegramBotsService } from '../services/vendor-telegram-bots.service';
import { VendorSettingsController } from '../vendor-settings.controller';

const REPORT: AprilConnectHealthReport = {
    checkedAt: '2026-12-22T06:00:00.000Z',
    durationMs: 3150,
    server: 'april-garant.ru',
    configured: true,
    ok: false,
    error: null,
    health: {
        ok: true,
        httpStatus: 200,
        version: '2.4.1',
        serverTime: '2026-12-22T06:00:00Z',
        error: null,
        durationMs: 120,
    },
    ready: {
        ok: false,
        httpStatus: 503,
        checks: [
            { name: 'db', ok: true, detail: null },
            { name: 'yookassa', ok: false, detail: 'GET /v3/me: timeout 3s' },
        ],
        error: 'Сервер не готов (HTTP 503), не прошли проверки: yookassa',
        durationMs: 3100,
    },
};

describe('VendorSettingsController: проверка сервера ссылок на оплату', () => {
    const check = jest.fn(() => Promise.resolve(REPORT));
    const controller = new VendorSettingsController(
        {} as VendorSettingsService,
        {} as VendorTelegramBotsService,
        {} as VendorTelegramBotTestService,
        { check } as unknown as AprilConnectHealthClient,
    );

    it('POST admin/vendor-settings/april-connect/check, ответ 200', () => {
        const handler = (
            VendorSettingsController.prototype as unknown as Record<
                string,
                object
            >
        ).checkAprilConnect;
        expect(
            Reflect.getMetadata(PATH_METADATA, VendorSettingsController),
        ).toBe('admin/vendor-settings');
        expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
            'april-connect/check',
        );
        expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
            RequestMethod.POST,
        );
        expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(200);
    });

    it('отдаёт отчёт клиента как DTO, поле в поле', async () => {
        const dto = await controller.checkAprilConnect();

        expect(check).toHaveBeenCalledTimes(1);
        expect(dto).toBeInstanceOf(AprilConnectHealthReportDto);
        expect(dto.ready.checks[1]).toBeInstanceOf(AprilConnectReadyCheckDto);
        expect(JSON.parse(JSON.stringify(dto))).toEqual(REPORT);
    });
});
