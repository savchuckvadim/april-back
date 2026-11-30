import type { VendorSettingsReader } from '@lib/vendor-settings';
import { CallReportScanUseCase } from '../use-cases/call-report-scan.use-case';
import { CallScanSettingsService } from '../scan/call-scan-settings.service';
import type { VoximplantCallsService } from '../services/voximplant-calls.service';
import {
    activityOf,
    makeFakeBitrix,
    SALES_BASE_CATEGORY,
    type FakeBitrixData,
} from '../scan/__tests__/call-scan-bitrix.fake';

export const DOMAIN = 'test.bitrix24.ru';

/** Строка телефонии: звонок давно закончился, чтобы выдержка его не держала. */
export const row = (
    activityId: number,
    overrides?: Record<string, unknown>,
) => ({
    CALL_ID: `call_${activityId}`,
    CRM_ACTIVITY_ID: activityId,
    PORTAL_USER_ID: 7,
    CALL_DURATION: 700,
    CALL_START_DATE: '2026-07-21T10:00:00+03:00',
    ...overrides,
});

export { activityOf };

export interface ScanDepsOptions {
    rows: ReturnType<typeof row>[];
    busy?: string[];
    /** Дела по номеру; нет — дело сделки с записью. */
    activityById?: Record<number, unknown>;
    salesUserIds?: number[];
    /** Данные фальшивого Битрикса: сделки, связи дел, компании контактов. */
    bitrix?: FakeBitrixData;
    /**
     * Вендорные настройки сканера; не заданы — сервиса настроек у сканера
     * нет (как в старых тестах): режим карточки выключен, выдержка 10 минут.
     */
    settings?: {
        CALL_SCAN_CLIENT_CARD_MODE?: string;
        CALL_SCAN_SETTLE_MINUTES?: string;
    };
    /** Ключи, у которых заглушек набралось на лимит. */
    stubExhausted?: string[];
    /** На портале нет воронки «ОП Основная». */
    noSalesCategory?: boolean;
    dispatchError?: boolean;
    claimTaken?: boolean;
    /** Сверка с телефонией (подставка); нет — сканер работает без неё. */
    reconciler?: { build: jest.Mock };
    /** Тревога «звонков нет» (подставка); нет — сканер работает без неё. */
    silence?: { check: jest.Mock };
}

/** Сканер на подставках: телефония, Битрикс, очередь, хранилище строк, настройки. */
export function makeScanDeps(
    voximplantClass: jest.MockedClass<typeof VoximplantCallsService>,
    options: ScanDepsOptions,
) {
    const findRecentCalls = jest.fn().mockResolvedValue({
        rows: options.rows,
        truncated: false,
        total: options.rows.length,
    });
    voximplantClass.mockImplementation(() => ({ findRecentCalls }) as never);
    const fake = makeFakeBitrix(options.bitrix);
    const getActivity = jest.fn((id: number) =>
        Promise.resolve(options.activityById?.[id] ?? activityOf(2)),
    );
    const getAllFresh = jest.fn(async (filter: { ID: number }) => ({
        activities: [await getActivity(filter.ID)].filter(Boolean),
    }));
    const bitrix = {
        activity: { getAllFresh, bindingList: fake.bindingList },
        contact: { companyItemsGet: fake.companyItemsGet },
        deal: { getList: fake.getList },
    };
    const portal = {
        getDealCategoryByCode: jest.fn(() =>
            options.noSalesCategory
                ? undefined
                : { bitrixId: SALES_BASE_CATEGORY },
        ),
    };
    const pbxService = {
        init: jest.fn().mockResolvedValue({ bitrix, PortalModel: portal }),
    };
    const store = {
        filterBusyDedupKeys: jest
            .fn()
            .mockResolvedValue(new Set(options.busy ?? [])),
        claimQueued: jest.fn().mockResolvedValue(options.claimTaken !== true),
        releaseQueued: jest.fn().mockResolvedValue(true),
    };
    const dispatcher = {
        dispatch: options.dispatchError
            ? jest.fn().mockRejectedValue(new Error('redis down'))
            : jest.fn().mockResolvedValue({}),
    };
    const config = { get: jest.fn(() => undefined) };
    const bxDepartment = {
        getFullDepartment: jest.fn().mockResolvedValue({
            department: {
                allUsers: (options.salesUserIds ?? [7]).map(id => ({
                    ID: String(id),
                })),
            },
        }),
    };
    const reader: VendorSettingsReader = {
        get: jest.fn(),
        getMany: jest.fn().mockResolvedValue(options.settings ?? {}),
    };
    const settingsService = options.settings
        ? new CallScanSettingsService(config as never, reader)
        : undefined;
    const stubGuard = options.stubExhausted
        ? {
              exhaustedKeys: jest
                  .fn()
                  .mockResolvedValue(new Set(options.stubExhausted)),
          }
        : undefined;
    const useCase = new CallReportScanUseCase(
        pbxService as never,
        store as never,
        dispatcher as never,
        config as never,
        bxDepartment as never,
        settingsService,
        stubGuard as never,
        options.reconciler as never,
        options.silence as never,
    );
    return {
        useCase,
        dispatcher,
        store,
        findRecentCalls,
        getActivity,
        getAllFresh,
        stubGuard,
        portal,
        ...fake,
    };
}
