import type { PBXService } from '@/modules/pbx';
import type { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
import { PortalViewIndicatorsService } from '../portal-view-indicators.service';
import type { PortalViewReader } from '../portal-view.reader';
import {
    changeFields,
    toSettingsPatch,
    viewFromSettings,
} from '../portal-view.util';
import {
    fieldItem,
    KPI_LIST_FIELDS,
    listField,
} from '../../report/__tests__/fixtures/kpi-list.fixture';
import {
    buildUseCase,
    DEFAULT_VIEW,
    DOMAIN,
    GROUP_ACCESS,
    settingValues,
    USER_ID,
} from './portal-view.fixtures';
import type { EventTagTitlesReader } from '../../report';

/** Каталог признаков: только встроенные названия. */
const TAG_TITLES = {
    read: jest.fn().mockResolvedValue({ taken_to_work: 'Взят в работу' }),
};

/**
 * «Настройки отчёта»: звонки по решению отдельно (ключ портала
 * report_view_decision_calls). По умолчанию выключено; при включении в
 * каталоге появляются колонки «План Звонок по решению» / «Звонок по
 * решению» и плановый показатель «Звонки по решению».
 */
const base = { domain: DOMAIN, requesterUserId: USER_ID };
const NOW = '2026-12-10T09:30:00.000Z';
const stamp = { updatedBy: 'Иванов Пётр', updatedAt: NOW };

const saveRequest = (
    fields: Partial<PortalViewSaveRequestDto>,
): PortalViewSaveRequestDto => ({ ...base, ...fields });

const [ACTION_FIELD, TYPE_FIELD, ...REST_FIELDS] = KPI_LIST_FIELDS;

/** Список KPI портала со звонком по решению. */
const FIELDS_WITH_DECISION = [
    ACTION_FIELD,
    listField('sales_kpi_event_type', 'PROPERTY_101', [
        ...TYPE_FIELD.items,
        fieldItem('call_in_progress', 'Звонок по решению', 30),
    ]),
    ...REST_FIELDS,
];

const DECISION_KEYS = [
    'ev:call_in_progress_plan',
    'ev:call_in_progress_done',
    'plan:decision_calls',
];

function buildService(decisionCallsEnabled: boolean) {
    const getListByCode = jest.fn((code: string) =>
        code === 'sales_kpi'
            ? { bitrixId: '55', bitrixfields: FIELDS_WITH_DECISION }
            : undefined,
    );
    const pbx = {
        init: jest.fn().mockResolvedValue({ PortalModel: { getListByCode } }),
    };
    const view = {
        read: jest
            .fn()
            .mockResolvedValue({ ...DEFAULT_VIEW, decisionCallsEnabled }),
    };
    const service = new PortalViewIndicatorsService(
        pbx as unknown as PBXService,
        view as unknown as PortalViewReader,
        TAG_TITLES as unknown as EventTagTitlesReader,
    );
    return { service, view };
}

describe('portal-view.util: звонки по решению отдельно', () => {
    it('ничего не сохранено — выключено; сохранённое «да» — включено; чужой тип — выключено', () => {
        expect(viewFromSettings(settingValues()).decisionCallsEnabled).toBe(
            false,
        );
        expect(
            viewFromSettings(settingValues({ reportViewDecisionCalls: true }))
                .decisionCallsEnabled,
        ).toBe(true);
        expect(
            viewFromSettings(
                settingValues({
                    reportViewDecisionCalls: 'да' as unknown as boolean,
                }),
            ).decisionCallsEnabled,
        ).toBe(false);
    });

    it('патч: флаг уходит в свой ключ только когда передан; подпись журнала', () => {
        expect(toSettingsPatch({ decisionCallsEnabled: true }, stamp)).toEqual({
            reportViewDecisionCalls: true,
            reportViewUpdatedBy: stamp.updatedBy,
            reportViewUpdatedAt: NOW,
        });
        expect(
            toSettingsPatch({ chartsEnabled: false }, stamp),
        ).not.toHaveProperty('reportViewDecisionCalls');
        expect(changeFields({ decisionCallsEnabled: false })).toEqual([
            'звонки по решению отдельно',
        ]);
    });
});

describe('PortalViewIndicatorsService: звонки по решению отдельно', () => {
    it('выключено — ни колонок, ни планового показателя', async () => {
        const { service } = buildService(false);

        const keys = (await service.forDomain(DOMAIN)).map(item => item.key);

        expect(keys.some(key => DECISION_KEYS.includes(key))).toBe(false);
    });

    it('включено — колонки после «Звонка» и план с фактом «Звонок по решению»', async () => {
        const { service } = buildService(true);

        const catalog = await service.forDomain(DOMAIN);
        const keys = catalog.map(item => item.key);

        expect(keys.slice(2, 6)).toEqual([
            'ev:call_plan',
            'ev:call_done',
            'ev:call_in_progress_plan',
            'ev:call_in_progress_done',
        ]);
        expect(
            catalog.find(item => item.key === 'plan:decision_calls'),
        ).toEqual({
            key: 'plan:decision_calls',
            group: 'plans',
            name: 'Звонки по решению',
            factKey: 'ev:call_in_progress_done',
        });
    });

    it('весь состав передан — настройки портала не читаются; часть — читаются', async () => {
        const { service, view } = buildService(false);

        const keys = (
            await service.forDomain(DOMAIN, {
                dueEnabled: false,
                decisionCallsEnabled: true,
                tasksOverdueEnabled: false,
                takenToWorkEnabled: false,
                takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
                sentToDecisionEnabled: false,
                tagColumns: [],
                clientTypeSplit: [],
            })
        ).map(item => item.key);
        expect(view.read).not.toHaveBeenCalled();
        expect(keys).toEqual(expect.arrayContaining(DECISION_KEYS));

        await service.forDomain(DOMAIN, { dueEnabled: true });
        expect(view.read).toHaveBeenCalledWith(DOMAIN);
    });

    it('варианты подколонок: включено на портале — колонки звонка по решению есть в выборе', async () => {
        const { service } = buildService(true);

        const { breakdownBases } = await service.breakdownOptions(DOMAIN);

        expect(breakdownBases).toEqual(
            expect.arrayContaining([
                'call_in_progress_plan',
                'call_in_progress_done',
            ]),
        );
    });

    it('варианты подколонок: выключено — колонок звонка по решению нет; переданный состав главнее', async () => {
        const { service, view } = buildService(false);

        const off = await service.breakdownOptions(DOMAIN);
        expect(off.breakdownBases).not.toContain('call_in_progress_done');

        const on = await service.breakdownOptions(DOMAIN, {
            dueEnabled: false,
            decisionCallsEnabled: true,
            tasksOverdueEnabled: false,
            takenToWorkEnabled: false,
            takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            sentToDecisionEnabled: false,
            tagColumns: [],
            clientTypeSplit: [],
        });
        expect(on.breakdownBases).toContain('call_in_progress_done');
        expect(view.read).toHaveBeenCalledTimes(1);
    });
});

describe('PortalViewUseCase: звонки по решению отдельно', () => {
    it('save: включение пишется в свой ключ, каталог — с флагом из запроса', async () => {
        const { useCase, writer, indicators } = buildUseCase(GROUP_ACCESS);
        writer.write.mockResolvedValue({
            ...DEFAULT_VIEW,
            decisionCallsEnabled: true,
        });

        const response = await useCase.save(
            saveRequest({ decisionCallsEnabled: true }),
        );

        expect(writer.write).toHaveBeenCalledWith(DOMAIN, {
            reportViewDecisionCalls: true,
            reportViewUpdatedBy: 'Иванов Пётр',
            reportViewUpdatedAt: expect.any(String) as string,
        });
        expect(indicators.forDomain).toHaveBeenCalledWith(DOMAIN, {
            decisionCallsEnabled: true,
        });
        expect(response.view.decisionCallsEnabled).toBe(true);
    });

    it('save: выключение вместе с названиями колонок и плана из прежнего каталога — отброшены, не 400', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);

        await useCase.save(
            saveRequest({
                decisionCallsEnabled: false,
                labels: {
                    'ev:call_in_progress_plan': 'На решение',
                    'plan:decision_calls': 'План на решение',
                    'ev:result_communication_plan': 'План дня',
                },
            }),
        );

        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewDecisionCalls: false,
                reportViewLabels: '{"ev:result_communication_plan":"План дня"}',
            }),
        );
    });

    it('get: каталог и варианты подколонок считаются с флагами прочитанного вида', async () => {
        const { useCase, indicators, reader } = buildUseCase(GROUP_ACCESS);
        reader.read.mockResolvedValue({
            ...DEFAULT_VIEW,
            decisionCallsEnabled: true,
        });

        const response = await useCase.get(base);

        expect(response.view.decisionCallsEnabled).toBe(true);
        const switches = {
            dueEnabled: false,
            decisionCallsEnabled: true,
            tasksOverdueEnabled: false,
            takenToWorkEnabled: false,
            takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            sentToDecisionEnabled: false,
            tagColumns: [],
            clientTypeSplit: [],
            clientTypeCommerceMerge: false,
        };
        expect(indicators.forDomain).toHaveBeenLastCalledWith(DOMAIN, switches);
        expect(indicators.breakdownOptions).toHaveBeenLastCalledWith(
            DOMAIN,
            switches,
        );
    });
});
