import {
    buildOwnerReportFacts,
    buildOwnerReportText,
    OWNER_REPORT_PERIOD_REFUSALS,
} from '@lib/sales-ai-analytics';
import {
    OCTOBER,
    call,
    resetCounter,
} from '@lib/sales-ai-analytics/model/owner-report/__tests__/owner-report.fixture';
import type { AiOwnerReportDto } from '../../dto/ai-owner-report.dto';
import { buildOwnerReportKey } from '../owner-report.cache-key.util';
import {
    AI_OWNER_REPORT_ERRORS,
    AI_OWNER_REPORT_PAYLOAD_VERSION,
    AI_OWNER_REPORT_TTL_SECONDS,
} from '../owner-report.const';
import {
    periodRefusalMessage,
    withPreliminaryPeriod,
} from '../owner-report-preliminary.util';
import { toOwnerReportDto } from '../owner-report.presenter';
import type { OwnerReportSnapshotPayload } from '../owner-report.types';

const DOMAIN = 'test.bitrix24.ru';

describe('buildOwnerReportKey: ключ кэша и jobId', () => {
    it('закрытый период — прежний ключ, без даты «по»', () => {
        expect(buildOwnerReportKey(DOMAIN, 'month', '2026-10')).toBe(
            'sales-ai-analytics:v1:test.bitrix24.ru:owner-report:v4:month:2026-10',
        );
        expect(buildOwnerReportKey(DOMAIN, 'quarter', '2026-Q3')).toBe(
            'sales-ai-analytics:v1:test.bitrix24.ru:owner-report:v4:quarter:2026-Q3',
        );
    });

    it('предварительный — тот же ключ плюс дата «по»; от финального месяца отличается', () => {
        const preliminary = buildOwnerReportKey(
            DOMAIN,
            'month',
            '2026-11',
            '2026-11-29',
        );
        expect(preliminary).toBe(
            'sales-ai-analytics:v1:test.bitrix24.ru:owner-report:v4:month:2026-11:preliminary:2026-11-29',
        );
        expect(preliminary).not.toBe(
            buildOwnerReportKey(DOMAIN, 'month', '2026-11'),
        );
        // Завтрашний запрос не получит вчерашний отчёт.
        expect(preliminary).not.toBe(
            buildOwnerReportKey(DOMAIN, 'month', '2026-11', '2026-11-30'),
        );
    });

    it('предварительный ключ под тем же разделом, что финальный: сброс кэша отчёта его захватывает', () => {
        const closed = buildOwnerReportKey(DOMAIN, 'month', '2026-11');
        const preliminary = buildOwnerReportKey(
            DOMAIN,
            'month',
            '2026-11',
            '2026-11-29',
        );
        expect(preliminary.startsWith(closed)).toBe(true);
        expect(
            preliminary.startsWith(
                `sales-ai-analytics:v1:${DOMAIN}:owner-report:`,
            ),
        ).toBe(true);
    });
});

describe('AI_OWNER_REPORT_TTL_SECONDS: сроки жизни кэша', () => {
    it('предварительный — два часа, закрытый — 30 суток, как раньше', () => {
        expect(AI_OWNER_REPORT_TTL_SECONDS.preliminary).toBe(2 * 60 * 60);
        expect(AI_OWNER_REPORT_TTL_SECONDS.ready).toBe(30 * 24 * 60 * 60);
        expect(AI_OWNER_REPORT_TTL_SECONDS.error).toBe(120);
    });
});

describe('periodRefusalMessage: тексты отказов', () => {
    it('прежние тексты и новый про первое число', () => {
        expect(periodRefusalMessage(OWNER_REPORT_PERIOD_REFUSALS.open)).toBe(
            'Период ещё не закончился: отчёт строится по закрытым периодам',
        );
        expect(
            periodRefusalMessage(OWNER_REPORT_PERIOD_REFUSALS.invalidKey),
        ).toBe(AI_OWNER_REPORT_ERRORS.periodKey);
        expect(
            periodRefusalMessage(OWNER_REPORT_PERIOD_REFUSALS.noCompletedDays),
        ).toBe(
            'В этом месяце ещё нет завершённых дней: предварительный отчёт будет доступен завтра',
        );
        expect(AI_OWNER_REPORT_ERRORS.preliminaryNoExport).toBe(
            'PDF и отправка доступны после окончания месяца',
        );
    });
});

describe('withPreliminaryPeriod: доступный предварительный период в ответе', () => {
    const base = { kind: 'month', periodKey: '2026-10' } as AiOwnerReportDto;

    it('середина месяца — ключ месяца и вчера по поясу портала; исходный объект цел', () => {
        const result = withPreliminaryPeriod(base, '2026-11-06', true);
        expect(result.preliminaryPeriod).toEqual({
            periodKey: '2026-11',
            to: '2026-11-05',
        });
        expect('preliminaryPeriod' in base).toBe(false);
    });

    it('первое число — null', () => {
        expect(
            withPreliminaryPeriod(base, '2026-11-01', true).preliminaryPeriod,
        ).toBeNull();
    });

    it('запросившему предварительный отчёт не разрешён — null в любой день', () => {
        expect(
            withPreliminaryPeriod(base, '2026-11-06', false).preliminaryPeriod,
        ).toBeNull();
        expect('preliminaryPeriod' in base).toBe(false);
    });
});

describe('toOwnerReportDto: признак «предварительный» и дата «по»', () => {
    beforeEach(resetCounter);

    const payload = (preliminary: boolean): OwnerReportSnapshotPayload => {
        const period = preliminary
            ? { ...OCTOBER, from: '2026-11-01', to: '2026-11-05' }
            : OCTOBER;
        const facts = buildOwnerReportFacts(
            [call({ day: preliminary ? '2026-11-03' : '2026-10-05' })],
            period,
            { managerIds: ['7'], minDurationByType: { default: 60 } },
        );
        return {
            version: AI_OWNER_REPORT_PAYLOAD_VERSION,
            kind: 'month',
            periodKey: preliminary ? '2026-11' : '2026-10',
            from: period.from,
            to: period.to,
            generatedAt: '2026-11-06T09:00:00.000Z',
            facts,
            previousFacts: null,
            text: buildOwnerReportText(facts, { preliminary }),
            narrative: {
                version: 'v',
                provider: null,
                model: null,
                tokens: null,
                accepted: 0,
                dropped: [],
                reason: null,
            },
            links: {},
            ...(preliminary ? { preliminary: true as const } : {}),
        };
    };

    it('предварительный: preliminary = true и preliminaryTo = дата «по»', () => {
        const dto = toOwnerReportDto(payload(true), []);
        expect(dto).toMatchObject({
            preliminary: true,
            preliminaryTo: '2026-11-05',
            to: '2026-11-05',
            availablePeriods: [],
        });
        expect(dto.text.title).toBe('Предварительный отчёт');
        expect(dto.text.periodLabel).toBe('1–5 ноября 2026, месяц не закончен');
    });

    it('закрытый: preliminary = false, даты «по» нет, тексты прежние', () => {
        const dto = toOwnerReportDto(payload(false), ['2026-10']);
        expect(dto.preliminary).toBe(false);
        expect('preliminaryTo' in dto).toBe(false);
        expect(dto.text.title).toBe(
            'Управленческий отчёт по отделу продаж за месяц',
        );
        expect(dto.text.periodLabel).toBe('1–31 октября 2026');
        expect(dto.availablePeriods).toEqual(['2026-10']);
    });
});
