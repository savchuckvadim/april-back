import { ReportPlansAttacher } from '../services/report-plans.attacher';

const DOMAIN = 'alfacentr.bitrix24.ru';

describe('ReportPlansAttacher — поле plans ответа отчёта', () => {
    it('сотрудники отчёта (ID строками) → план периода из сервиса планов', async () => {
        const plans = { from: '2026-12-01', to: '2026-12-31', users: [] };
        const periods = { calculate: jest.fn().mockResolvedValue(plans) };

        const field = await new ReportPlansAttacher(periods as never).attach(
            DOMAIN,
            ['25', '31', 'мусор'],
            '2026-12-01',
            '2026-12-31',
        );

        expect(field).toEqual({ plans });
        expect(periods.calculate).toHaveBeenCalledWith(DOMAIN, {
            userIds: [25, 31],
            from: '2026-12-01',
            to: '2026-12-31',
        });
    });

    it('сбой расчёта планов отчёт не роняет — ответ без поля', async () => {
        const periods = {
            calculate: jest.fn().mockRejectedValue(new Error('DB down')),
        };

        await expect(
            new ReportPlansAttacher(periods as never).attach(
                DOMAIN,
                ['25'],
                '2026-12-01',
                '2026-12-31',
            ),
        ).resolves.toEqual({});
    });
});
