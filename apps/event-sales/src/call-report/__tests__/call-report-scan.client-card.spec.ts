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

const CONTACT = 3;

const COMPANY = 4;

const SMART = 1064;

const CALLER = 7;

const ALL = { CALL_SCAN_CLIENT_CARD_MODE: 'on', CALL_SCAN_SETTLE_MINUTES: '0' };

const OFF = {
    CALL_SCAN_CLIENT_CARD_MODE: 'off',
    CALL_SCAN_SETTLE_MINUTES: '0',
};

const openDeal = (overrides: Partial<FakeDeal> = {}): FakeDeal => ({
    ID: 700,
    COMPANY_ID: '22',
    CATEGORY_ID: SALES_BASE_CATEGORY,
    CLOSED: 'N',
    ASSIGNED_BY_ID: String(CALLER),
    DATE_MODIFY: '2026-11-20T10:00:00+03:00',
    ...overrides,
});

const CONTACT_CALL_BINDINGS = {
    101: [
        { entityTypeId: CONTACT, entityId: 11 },
        { entityTypeId: COMPANY, entityId: 22 },
    ],
};

/** Что ушло в очередь: задание звонка по номеру дела. */
const payloadOf = (
    dispatch: jest.Mock,
    activityId: number,
): Record<string, unknown> =>
    (dispatch.mock.calls as unknown[][])
        .map(call => call[2] as Record<string, unknown>)
        .find(payload => payload.activityId === activityId) ?? {};

describe('CallReportScanUseCase: настройка «все звонки сотрудников» выключена (по умолчанию)', () => {
    afterEach(() => jest.clearAllMocks());

    it.each([
        ['контакт', CONTACT],
        ['компания', COMPANY],
        ['смарт-процесс', SMART],
    ])(
        '%s — пропуск как «не сделка», ни одного запроса поиска сделки',
        async (_name, typeId) => {
            const {
                useCase,
                dispatcher,
                bindingList,
                companyItemsGet,
                getList,
                portal,
            } = makeScanDeps(MockedVoximplant, {
                rows: [row(101)],
                activityById: { 101: activityOf(typeId, 22) },
                bitrix: { deals: [openDeal()] },
                settings: OFF,
            });
            const result = await useCase.execute(DOMAIN);
            expect(result.skippedNonDeal).toBe(1);
            expect(result.takenByClientCard).toBe(0);
            expect(result.resolvedDeal).toBe(0);
            expect(dispatcher.dispatch).not.toHaveBeenCalled();
            expect(bindingList).not.toHaveBeenCalled();
            expect(companyItemsGet).not.toHaveBeenCalled();
            expect(getList).not.toHaveBeenCalled();
            // Воронку на портале не искали: режим выключен.
            expect(portal.getDealCategoryByCode).not.toHaveBeenCalled();
        },
    );

    it('сервиса настроек нет (старое поведение) — то же самое', async () => {
        const { useCase, getList } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            activityById: { 101: activityOf(COMPANY, 22) },
            bitrix: { deals: [openDeal()] },
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.skippedNonDeal).toBe(1);
        expect(getList).not.toHaveBeenCalled();
    });
});

describe('CallReportScanUseCase: настройка включена — берутся все звонки сотрудников', () => {
    afterEach(() => jest.clearAllMocks());

    it('контакт с компанией и сделкой звонившего → в очередь по этой сделке, как обычный звонок (с карточкой)', async () => {
        const { useCase, dispatcher, store } = makeScanDeps(MockedVoximplant, {
            rows: [row(101, { CALL_DURATION: 1500 })],
            activityById: { 101: activityOf(CONTACT, 11) },
            bitrix: {
                bindings: CONTACT_CALL_BINDINGS,
                deals: [openDeal({ ID: 700 })],
            },
            settings: ALL,
        });
        const result = await useCase.execute(DOMAIN);
        expect(result).toMatchObject({
            enqueued: 1,
            takenByClientCard: 1,
            resolvedDeal: 1,
            willTake: 1,
            skippedNonDeal: 0,
        });
        expect(result.willTakeByDuration.from25Min).toBe(1);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-transcribe',
            expect.objectContaining({
                domain: DOMAIN,
                activityId: 101,
                dealId: 700,
                entityType: 'deal',
                callerUserId: CALLER,
            }),
            `${DOMAIN}:101`,
            expect.anything(),
        );
        expect(payloadOf(dispatcher.dispatch, 101)).not.toHaveProperty(
            'skipCard',
        );
        // Строка звонка привязана к найденной сделке, а не к контакту.
        expect(store.claimQueued).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'deal', entityId: '700' }),
        );
    });

    it('у компании сделки нет — звонок ВСЁ РАВНО берётся: по компании, без карточки', async () => {
        const { useCase, dispatcher, store } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            activityById: { 101: activityOf(COMPANY, 22) },
            settings: ALL,
        });
        const result = await useCase.execute(DOMAIN);
        expect(result).toMatchObject({
            enqueued: 1,
            takenByClientCard: 1,
            resolvedDeal: 0,
            skippedNonDeal: 0,
        });
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            dealId: 22,
            entityType: 'company',
            skipCard: true,
        });
        expect(store.claimQueued).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'company', entityId: '22' }),
        );
    });

    it('контакт без компании и сделки — по контакту, без карточки', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            activityById: { 101: activityOf(CONTACT, 11) },
            bitrix: {
                bindings: { 101: [{ entityTypeId: CONTACT, entityId: 11 }] },
            },
            settings: ALL,
        });
        await useCase.execute(DOMAIN);
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            dealId: 11,
            entityType: 'contact',
            skipCard: true,
        });
    });

    it('смарт-процесс без компании и контакта — берётся без сущности: в строку пишется NULL, без карточки', async () => {
        const { useCase, dispatcher, store } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            activityById: { 101: activityOf(SMART, 5) },
            settings: ALL,
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.enqueued).toBe(1);
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            entityType: 'none',
            dealId: 0,
            skipCard: true,
        });
        const claim = (
            store.claimQueued.mock.calls as unknown[][]
        )[0][0] as Record<string, unknown>;
        expect(claim).not.toHaveProperty('entityType');
        expect(claim).not.toHaveProperty('entityId');
    });

    it('сделка только у другого сотрудника — звонок идёт по ней как по контексту', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            activityById: { 101: activityOf(COMPANY, 22) },
            bitrix: { deals: [openDeal({ ID: 700, ASSIGNED_BY_ID: '557' })] },
            settings: ALL,
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.resolvedDeal).toBe(1);
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            dealId: 700,
            entityType: 'deal',
        });
    });

    it('закрытая сделка и сделка другой воронки — не контекст: звонок берётся по компании', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
            activityById: { 101: activityOf(COMPANY, 22) },
            bitrix: {
                deals: [
                    openDeal({ ID: 700, CLOSED: 'Y' }),
                    openDeal({ ID: 701, CATEGORY_ID: '17' }),
                ],
            },
            settings: ALL,
        });
        await useCase.execute(DOMAIN);
        expect(payloadOf(dispatcher.dispatch, 101)).toMatchObject({
            entityType: 'company',
            dealId: 22,
        });
    });
});
