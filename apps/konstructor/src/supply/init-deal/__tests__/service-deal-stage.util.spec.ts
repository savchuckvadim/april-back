import { daysUntilContractEnd } from '../lib/service-deal-stage.util';

describe('service-deal-stage.util', () => {
    const NOW = new Date('2026-09-11T00:00:00+03:00');

    describe('daysUntilContractEnd', () => {
        it('считает остаток дней до конца договора', () => {
            expect(daysUntilContractEnd('2026-09-21T00:00:00+03:00', NOW)).toBe(
                10,
            );
        });

        it('для истёкшего договора отдаёт отрицательное число', () => {
            expect(daysUntilContractEnd('2026-09-01T00:00:00+03:00', NOW)).toBe(
                -10,
            );
        });

        it('нет даты или дата нечитаема — null', () => {
            expect(daysUntilContractEnd(null, NOW)).toBeNull();
            expect(daysUntilContractEnd(undefined, NOW)).toBeNull();
            expect(daysUntilContractEnd('', NOW)).toBeNull();
            expect(daysUntilContractEnd('не дата', NOW)).toBeNull();
        });
    });
});
