import { Logger } from '@nestjs/common';
import {
    NOW,
    row,
    setupSpendService as setup,
} from './transcription-spend.fixture';

/** 08.12.2026: облачный Whisper Cloud.ru — платный, по своей цене. */
describe('TranscriptionSpendService — Cloud.ru', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    const rows = {
        domain: [
            row('a.bitrix24.ru', 'yandex', 1, 600),
            row('a.bitrix24.ru', 'local-whisper:cloudru', 2, 6000),
            row('a.bitrix24.ru', 'local-whisper:groq', 4, 6000),
        ],
    };

    it('сводка: Cloud.ru по цене из настроек (дробной), Groq бесплатно; обе цены в ответе', async () => {
        const summary = await setup({
            byGroup: rows,
            cloudruPrice: '36,6',
        }).service.summary('2026-11', NOW);

        expect(summary.kopecksPerMinute).toBe(60);
        expect(summary.cloudruKopecksPerMinute).toBe(36.6);
        // rub — Яндекс: 10 мин × 0,6 ₽; Cloud.ru отдельно: 100 мин × 0,366 ₽.
        expect(summary.totals).toMatchObject({ rub: 6, cloudruRub: 36.6 });
        expect(
            summary.portals[0].providers.map(item => [item.provider, item.rub]),
        ).toEqual([
            ['yandex', 6],
            ['whisper-groq', 0],
            ['whisper-cloudru', 36.6],
        ]);
    });

    it('цена Cloud.ru мусорная — 36,6 по умолчанию; своя цена — считаем по ней', async () => {
        const fallback = await setup({
            byGroup: rows,
            cloudruPrice: 'дорого',
        }).service.portal('a.bitrix24.ru', '2026-11', NOW);
        expect(fallback.cloudruKopecksPerMinute).toBe(36.6);

        const custom = await setup({
            byGroup: rows,
            cloudruPrice: '50',
        }).service.portal('a.bitrix24.ru', '2026-11', NOW);
        expect(custom.cloudruKopecksPerMinute).toBe(50);
        expect(custom.totals).toMatchObject({ rub: 6, cloudruRub: 50 });
    });

    it('расход для лимита Яндекса: Cloud.ru в rub не попадает, считается в cloudruRub', async () => {
        const spend = await setup({ byGroup: rows }).service.yandexMonth(
            'a.bitrix24.ru',
            NOW,
        );
        expect(spend.totals.rub).toBe(6);
        expect(spend.totals.cloudruRub).toBe(36.6);
    });
});
