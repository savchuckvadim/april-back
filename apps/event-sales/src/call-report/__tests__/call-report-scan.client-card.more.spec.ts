import { Logger } from '@nestjs/common';
import { VoximplantCallsService } from '../services/voximplant-calls.service';
import {
    SALES_BASE_CATEGORY,
    type FakeDeal,
} from '../scan/__tests__/call-scan-bitrix.fake';
import { activityOf, DOMAIN, makeScanDeps, row } from './call-scan.fixture';

jest.mock('../services/voximplant-calls.service');

const MockedVoximplant = VoximplantCallsService as jest.MockedClass<
    typeof VoximplantCallsService
>;

const COMPANY = 4;

const CALLER = 7;

const ALL = { CALL_SCAN_CLIENT_CARD_MODE: 'on', CALL_SCAN_SETTLE_MINUTES: '0' };

const openDeal = (overrides: Partial<FakeDeal> = {}): FakeDeal => ({
    ID: 700,
    COMPANY_ID: '22',
    CATEGORY_ID: SALES_BASE_CATEGORY,
    CLOSED: 'N',
    ASSIGNED_BY_ID: String(CALLER),
    DATE_MODIFY: '2026-11-20T10:00:00+03:00',
    ...overrides,
});

/** Что ушло в очередь: задание звонка по номеру дела. */
const payloadOf = (
    dispatch: jest.Mock,
    activityId: number,
): Record<string, unknown> =>
    (dispatch.mock.calls as unknown[][])
        .map(call => call[2] as Record<string, unknown>)
        .find(payload => payload.activityId === activityId) ?? {};

describe('CallReportScanUseCase: настройка включена — берутся все звонки сотрудников', () => {
    afterEach(() => jest.clearAllMocks());

    it('несколько сделок — самая свежая по дате изменения', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            activityById: { 101: activityOf(COMPANY, 22) },
            bitrix: {
                deals: [
                    openDeal({
                        ID: 700,
                        DATE_MODIFY: '2026-11-10T10:00:00+03:00',
                    }),
                    openDeal({
                        ID: 701,
                        DATE_MODIFY: '2026-11-25T10:00:00+03:00',
                    }),
                ],
            },
            settings: ALL,
        });
        await useCase.execute(DOMAIN);
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            dealId: 701,
        });
    });

    it('сделка и лид идут как раньше, без поиска', async () => {
        const { useCase, dispatcher, getList } = makeScanDeps(
            MockedVoximplant,
            {
                rows: [row(101), row(102)],
                activityById: {
                    101: activityOf(2, 555),
                    102: activityOf(1, 66),
                },
                settings: ALL,
            },
        );
        const result = await useCase.execute(DOMAIN);
        expect(result.enqueued).toBe(2);
        expect(result.takenByClientCard).toBe(0);
        expect(getList).not.toHaveBeenCalled();
        expect(payloadOf(dispatcher.dispatch, 102)).toMatchObject({
            dealId: 66,
            entityType: 'lead',
        });
        expect(payloadOf(dispatcher.dispatch, 102)).not.toHaveProperty(
            'skipCard',
        );
    });

    it('нет записи у дела — единственный пропуск такого звонка; поиск сделки не тратим', async () => {
        const { useCase, getList, dispatcher } = makeScanDeps(
            MockedVoximplant,
            {
                rows: [row(101)],
                activityById: { 101: activityOf(COMPANY, 22, false) },
                bitrix: { deals: [openDeal()] },
                settings: ALL,
            },
        );
        const result = await useCase.execute(DOMAIN);
        expect(result.skippedNoAudio).toBe(1);
        expect(result.skippedNonDeal).toBe(0);
        expect(getList).not.toHaveBeenCalled();
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('кэш в пределах прохода: две записи одной компании — один поиск сделки', async () => {
        const { useCase, getList, dispatcher } = makeScanDeps(
            MockedVoximplant,
            {
                rows: [row(101), row(102)],
                activityById: {
                    101: activityOf(COMPANY, 22),
                    102: activityOf(COMPANY, 22),
                },
                bitrix: { deals: [openDeal()] },
                settings: ALL,
            },
        );
        const result = await useCase.execute(DOMAIN);
        expect(result.takenByClientCard).toBe(2);
        expect(result.resolvedDeal).toBe(2);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(2);
        expect(getList).toHaveBeenCalledTimes(1);
    });

    it('сбой Битрикса при поиске — звонок берётся без сделки, предупреждение в журнал, проход не падает', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101), row(102)],
            activityById: {
                101: activityOf(COMPANY, 22),
                102: activityOf(2, 555),
            },
            bitrix: { failWith: new Error('QUERY_LIMIT_EXCEEDED') },
            settings: ALL,
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.enqueued).toBe(2);
        expect(result.resolvedDeal).toBe(0);
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            entityType: 'company',
            dealId: 22,
        });
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('QUERY_LIMIT_EXCEEDED'),
        );
        warn.mockRestore();
    });

    it('на портале нет воронки «ОП Основная» — звонок берётся по компании, предупреждение в журнал', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { useCase, getList, dispatcher } = makeScanDeps(
            MockedVoximplant,
            {
                rows: [row(101)],
                activityById: { 101: activityOf(COMPANY, 22) },
                bitrix: { deals: [openDeal()] },
                settings: ALL,
                noSalesCategory: true,
            },
        );
        const result = await useCase.execute(DOMAIN);
        expect(result.enqueued).toBe(1);
        expect(getList).not.toHaveBeenCalled();
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            entityType: 'company',
        });
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('не найдена воронка «ОП Основная»'),
        );
        warn.mockRestore();
    });

    it('догон без карточек (skipCard) едет в задание и сделке, и звонку без сделки; алерты — по флагу skipAlerts', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101), row(102)],
            activityById: {
                101: activityOf(2, 555),
                102: activityOf(COMPANY, 22),
            },
            settings: ALL,
        });
        await useCase.execute(DOMAIN, { skipCard: true, skipAlerts: true });
        for (const id of [101, 102]) {
            expect(payloadOf(dispatcher.dispatch, id)).toMatchObject({
                skipCard: true,
                skipAlerts: true,
            });
        }
    });

    it('строка журнала печатает новые счётчики', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [row(101), row(102)],
            activityById: {
                101: activityOf(COMPANY, 22),
                102: activityOf(COMPANY, 99),
            },
            bitrix: { deals: [openDeal()] },
            settings: ALL,
        });
        await useCase.execute(DOMAIN);
        const line = log.mock.calls
            .map(call => String(call[0]))
            .find(text => text.startsWith('Скан '));
        expect(line).toContain('взято звонков не из сделки и не из лида 2');
        expect(line).toContain('из них со сделкой 1');
        log.mockRestore();
    });
});
