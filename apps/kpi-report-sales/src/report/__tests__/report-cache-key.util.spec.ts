import {
    buildCallingStatJobId,
    buildCallingStatResultKey,
    buildKpiReportJobId,
    buildKpiReportResultKey,
    buildReportRequestKey,
    buildReportUsersKey,
} from '../cache/report-cache-key.util';
import { normalizeReportPeriod } from '../../shared/lib/date-util';

describe('buildReportUsersKey', () => {
    it('дедуп, сортировка, отброс мусора', () => {
        expect(buildReportUsersKey(['34', 12, '34', '', undefined, 'x'])).toBe(
            '12_34',
        );
    });

    it('пустой список → all', () => {
        expect(buildReportUsersKey([])).toBe('all');
    });
});

describe('ключи результата и jobId', () => {
    it('resultKey детерминирован и содержит версию', () => {
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34'),
        ).toBe('v3:result:2026-07-01_2026-07-30:12_34');
        expect(
            buildCallingStatResultKey('2026-07-01', '2026-07-30', '12_34'),
        ).toBe('v1:result:2026-07-01_2026-07-30:12_34');
    });

    it('отчёт с «К исполнению» — свой ключ и свой jobId (хвост due2: прежний due мог хранить заниженное); выключено — как без варианта', () => {
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34', {
                dueEnabled: true,
            }),
        ).toBe('v3:result:2026-07-01_2026-07-30:12_34:due2');
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34', {
                dueEnabled: false,
            }),
        ).toBe(buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34'));
        expect(
            buildKpiReportJobId(
                'a.bitrix24.ru',
                '2026-07-01',
                '2026-07-30',
                '12_34',
                { dueEnabled: true },
            ),
        ).toBe('kpi-report:v3:a.bitrix24.ru:2026-07-01_2026-07-30:12_34:due2');
    });

    it('звонки по решению отдельно — хвост dc после due; выключено — ключ прежний', () => {
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34', {
                decisionCallsEnabled: true,
            }),
        ).toBe('v3:result:2026-07-01_2026-07-30:12_34:dc');
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34', {
                dueEnabled: true,
                decisionCallsEnabled: true,
            }),
        ).toBe('v3:result:2026-07-01_2026-07-30:12_34:due2:dc');
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34', {
                dueEnabled: false,
                decisionCallsEnabled: false,
            }),
        ).toBe(buildKpiReportResultKey('2026-07-01', '2026-07-30', '12_34'));
        expect(
            buildKpiReportJobId(
                'a.bitrix24.ru',
                '2026-07-01',
                '2026-07-30',
                '12_34',
                { decisionCallsEnabled: true },
            ),
        ).toBe('kpi-report:v3:a.bitrix24.ru:2026-07-01_2026-07-30:12_34:dc');
    });

    it('просрочки по задачам — хвост to; подколонки — хвост bd с хэшем набора', () => {
        const base = buildKpiReportResultKey('2026-07-01', '2026-07-30', '1');
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '1', {
                tasksOverdueEnabled: true,
            }),
        ).toBe(`${base}:to`);
        // Пустые наборы — ключ прежний (версия кэша не меняется).
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '1', {
                tagColumns: [],
                clientTypeSplit: [],
            }),
        ).toBe(base);
        const tagged = (title: string) =>
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '1', {
                tagColumns: [
                    {
                        tag: 'law_forum',
                        title,
                        indicators: ['presentation_done'],
                    },
                ],
            });
        expect(tagged('Юрфорум')).toMatch(/:bd[0-9a-f]{12}$/);
        expect(tagged('Юрфорум')).toBe(tagged('Юрфорум'));
        // Название признака — в заголовке колонки: другое название — другой ключ.
        expect(tagged('Форум')).not.toBe(tagged('Юрфорум'));
        expect(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '1', {
                clientTypeSplit: ['call_done'],
            }),
        ).not.toBe(
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '1', {
                clientTypeSplit: ['presentation_done'],
            }),
        );
    });

    it('jobId включает домен (изоляция порталов) и различает эндпоинты', () => {
        const kpi = buildKpiReportJobId(
            'a.bitrix24.ru',
            '2026-07-01',
            '2026-07-30',
            '12_34',
        );
        const calling = buildCallingStatJobId(
            'a.bitrix24.ru',
            '2026-07-01',
            '2026-07-30',
            '12_34',
        );
        expect(kpi).toBe(
            'kpi-report:v3:a.bitrix24.ru:2026-07-01_2026-07-30:12_34',
        );
        expect(calling).toBe(
            'calling-stat:v1:a.bitrix24.ru:2026-07-01_2026-07-30:12_34',
        );
        expect(
            buildKpiReportJobId(
                'b.bitrix24.ru',
                '2026-07-01',
                '2026-07-30',
                '12_34',
            ),
        ).not.toBe(kpi);
    });

    it('легаси и канон одного периода дают ОДИН jobId (сквозной дедуп)', () => {
        const canonical = normalizeReportPeriod('2026-07-01', '2026-07-30');
        const legacy = normalizeReportPeriod('01.07.2026', '31.07.2026');
        expect(
            buildKpiReportJobId(
                'a.bitrix24.ru',
                canonical.fromIso,
                canonical.toIsoInclusive,
                '12',
            ),
        ).toBe(
            buildKpiReportJobId(
                'a.bitrix24.ru',
                legacy.fromIso,
                legacy.toIsoInclusive,
                '12',
            ),
        );
    });

    it('requestKey — формат from|to|ids (матчинг фронта)', () => {
        expect(buildReportRequestKey('2026-07-01', '2026-07-30', '12_34')).toBe(
            '2026-07-01|2026-07-30|12_34',
        );
    });

    it('режим хранилища on — хвост ds у ключа и jobId отчёта и статистики звонков; иначе ключи прежние', () => {
        expect(
            buildKpiReportResultKey(
                '2026-07-01',
                '2026-07-30',
                '12',
                { dueEnabled: true },
                true,
            ),
        ).toBe('v3:result:2026-07-01_2026-07-30:12:due2:ds');
        expect(
            buildKpiReportJobId(
                'a.bitrix24.ru',
                '2026-07-01',
                '2026-07-30',
                '12',
                {},
                true,
            ),
        ).toBe('kpi-report:v3:a.bitrix24.ru:2026-07-01_2026-07-30:12:ds');
        expect(
            buildCallingStatResultKey('2026-07-01', '2026-07-30', '12', true),
        ).toBe('v1:result:2026-07-01_2026-07-30:12:ds');
        expect(
            buildCallingStatJobId(
                'a.bitrix24.ru',
                '2026-07-01',
                '2026-07-30',
                '12',
                true,
            ),
        ).toBe('calling-stat:v1:a.bitrix24.ru:2026-07-01_2026-07-30:12:ds');
        expect(
            buildCallingStatResultKey('2026-07-01', '2026-07-30', '12'),
        ).toBe('v1:result:2026-07-01_2026-07-30:12');
    });

    it('«ИП, физлица, адвокаты — в коммерцию» меняет хэш подколонок, выключенная — ключ прежний', () => {
        const key = (merge?: boolean) =>
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12', {
                clientTypeSplit: ['call_done'],
                ...(merge === undefined
                    ? {}
                    : { clientTypeCommerceMerge: merge }),
            });
        expect(key(false)).toBe(key());
        expect(key(true)).not.toBe(key());
    });

    it('«Взято в работу» — хвост tw (коммерция не по умолчанию — с кодами), «На решение» — sd; выключено — ключ прежний', () => {
        const base = 'v3:result:2026-07-01_2026-07-30:12';
        const key = (variant: Parameters<typeof buildKpiReportResultKey>[3]) =>
            buildKpiReportResultKey('2026-07-01', '2026-07-30', '12', variant);

        expect(
            key({ takenToWorkEnabled: false, sentToDecisionEnabled: false }),
        ).toBe(base);
        expect(key({ takenToWorkEnabled: true })).toBe(`${base}:tw`);
        expect(
            key({
                takenToWorkEnabled: true,
                takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            }),
        ).toBe(`${base}:tw`);
        expect(
            key({
                takenToWorkEnabled: true,
                takenToWorkCommerceTypes: ['commerc'],
            }),
        ).toBe(`${base}:tw-commerc`);
        expect(
            key({ takenToWorkEnabled: true, sentToDecisionEnabled: true }),
        ).toBe(`${base}:tw:sd`);
        expect(
            buildKpiReportJobId('d', '2026-07-01', '2026-07-30', '12', {
                sentToDecisionEnabled: true,
            }),
        ).toBe('kpi-report:v3:d:2026-07-01_2026-07-30:12:sd');
    });
});
