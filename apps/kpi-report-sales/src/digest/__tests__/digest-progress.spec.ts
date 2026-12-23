import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import { DigestProgress, settledWithin } from '../use-cases/digest-progress';

/**
 * Окно «следующая часть успела»: успела — промежуточного ответа нет и он
 * даже не собирается; не успела — промежуточный уходит, пока она идёт, и
 * дописывается раньше, чем вызывающий получит часть; сбой записи — только
 * предупреждение.
 */

const delay = (ms: number) =>
    new Promise<void>(resolve => setTimeout(resolve, ms));

const report = { generatedAt: 'x' } as KpiDigestReportDto;

describe('settledWithin', () => {
    it('готово раньше окна — true; не готово — false; сбой — тоже «готово»', async () => {
        await expect(settledWithin(Promise.resolve(1), 50)).resolves.toBe(true);
        await expect(settledWithin(delay(30), 0)).resolves.toBe(false);
        const failed = Promise.reject(new Error('Битрикс упал'));
        await expect(settledWithin(failed, 50)).resolves.toBe(true);
        await expect(failed).rejects.toThrow('Битрикс упал');
    });
});

describe('DigestProgress', () => {
    const logger = () => ({ warn: jest.fn() });

    it('часть успела за окно — промежуточный не собирается и не уходит', async () => {
        const publish = jest.fn(() => Promise.resolve());
        const snapshot = jest.fn(() => report);
        const progress = new DigestProgress(publish, 50, logger(), 'т');

        await expect(
            progress.stage(snapshot, () => Promise.resolve('B')),
        ).resolves.toBe('B');

        expect(snapshot).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
        expect(progress.sentAtMs).toEqual([]);
    });

    it('часть не успела — промежуточный уходит до того, как вызывающий получит часть', async () => {
        const order: string[] = [];
        const publish = jest.fn(async () => {
            await delay(20);
            order.push('промежуточный записан');
        });
        const progress = new DigestProgress(publish, 0, logger(), 'т');

        const value = await progress.stage(
            () => report,
            async () => {
                await delay(3);
                order.push('часть готова');
                return 'B';
            },
        );
        order.push('вызывающий получил часть');

        expect(value).toBe('B');
        expect(publish).toHaveBeenCalledWith(report);
        // Часть кончилась во время записи — но отдаётся только после неё:
        // итог не может лечь раньше промежуточного.
        expect(order).toEqual([
            'часть готова',
            'промежуточный записан',
            'вызывающий получил часть',
        ]);
        expect(progress.sentAtMs).toHaveLength(1);
    });

    it('без публикатора (клиент без progressive) — часть как есть, без ожидания окна', async () => {
        const snapshot = jest.fn(() => report);
        const progress = new DigestProgress(null, 0, logger(), 'т');

        await expect(
            progress.stage(snapshot, async () => {
                await delay(5);
                return 'C';
            }),
        ).resolves.toBe('C');
        expect(snapshot).not.toHaveBeenCalled();
    });

    it('запись промежуточного упала — предупреждение, часть отдаётся', async () => {
        const log = logger();
        const progress = new DigestProgress(
            () => Promise.reject(new Error('Redis недоступен')),
            0,
            log,
            '[a.bitrix24.ru] дайджест 2026-12-23',
        );

        await expect(
            progress.stage(
                () => report,
                async () => {
                    await delay(5);
                    return 'B';
                },
            ),
        ).resolves.toBe('B');
        expect(log.warn).toHaveBeenCalledWith(
            '[a.bitrix24.ru] дайджест 2026-12-23: промежуточный ответ не отправлен — Redis недоступен',
        );
        expect(progress.sentAtMs).toEqual([]);
    });

    it('часть упала после окна — ошибка доходит до вызывающего (не глотается)', async () => {
        const publish = jest.fn(() => Promise.resolve());
        const progress = new DigestProgress(publish, 0, logger(), 'т');

        await expect(
            progress.stage(
                () => report,
                async () => {
                    await delay(5);
                    throw new Error('«Пересчитать» новее');
                },
            ),
        ).rejects.toThrow('«Пересчитать» новее');
        expect(publish).toHaveBeenCalledTimes(1);
    });
});
