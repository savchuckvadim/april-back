import { buildReportUsersKey } from '../../report';
import { buildDigestJobId } from '../cache/digest-cache-key.util';

/**
 * jobId генерации дайджеста — точный запрос: портал, день и итоговый
 * отсортированный набор сотрудников (не «сырой» фильтр); «Пересчитать» —
 * своя задача.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const DAY = '2026-12-18';

describe('buildDigestJobId', () => {
    it('один набор сотрудников в любом порядке и с дублями — один jobId', () => {
        const a = buildDigestJobId(DOMAIN, DAY, buildReportUsersKey([7, '42']));
        const b = buildDigestJobId(
            DOMAIN,
            DAY,
            buildReportUsersKey(['42', 7, 7]),
        );

        expect(a).toBe(b);
        expect(a).toBe(`digest:v1:${DOMAIN}:${DAY}:7_42`);
    });

    it('другая выборка — другой jobId (свой расчёт)', () => {
        expect(
            buildDigestJobId(DOMAIN, DAY, buildReportUsersKey([7, 42])),
        ).not.toBe(buildDigestJobId(DOMAIN, DAY, buildReportUsersKey([7])));
    });

    it('«Пересчитать» — своя задача с хвостом :force', () => {
        expect(buildDigestJobId(DOMAIN, DAY, '7_42', true)).toBe(
            `digest:v1:${DOMAIN}:${DAY}:7_42:force`,
        );
    });
});
