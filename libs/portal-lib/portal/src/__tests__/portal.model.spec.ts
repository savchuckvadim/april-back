/**
 * PortalModel: построение UF_CRM-имён полей.
 *
 * `bitrixId` в БД портала неоднороден: konstructor-строки хранят полное имя
 * («UF_CRM_1684144993»), остальные — суффикс («CONTRACT_TYPE», «1687967605»).
 * Двойной префикс ломал селекты сделок и живой словарь enum-элементов.
 */
import { PortalModel } from '../services/portal.model';
import { IField, IPortal } from '../interfaces/portal.interface';
import { TelegramService } from '@lib/telegram/telegram.service';

const telegramStub = undefined as unknown as TelegramService;

const makeField = (code: string, bitrixId: string): IField =>
    ({
        code,
        bitrixId,
        items: [],
    }) as unknown as IField;

const makePortal = (dealFields: IField[]): IPortal =>
    ({
        deals: [{ bitrixfields: dealFields, categories: [] }],
        company: { bitrixfields: [] },
        measures: [],
    }) as unknown as IPortal;

describe('PortalModel UF_CRM-имена', () => {
    it('приклеивает префикс к суффиксному bitrixId', () => {
        const model = new PortalModel(
            makePortal([makeField('contract_start', 'CONTRACT_START')]),
            telegramStub,
        );
        expect(model.getDealFieldBitrixIdByCode('contract_start')).toBe(
            'UF_CRM_CONTRACT_START',
        );
    });

    it('НЕ дублирует префикс, когда bitrixId уже полное имя (konstructor)', () => {
        const model = new PortalModel(
            makePortal([makeField('contract_type', 'UF_CRM_1684144993')]),
            telegramStub,
        );
        expect(model.getDealFieldBitrixIdByCode('contract_type')).toBe(
            'UF_CRM_1684144993',
        );
    });

    it('числовой суффикс тоже префиксуется', () => {
        const model = new PortalModel(
            makePortal([makeField('contract_end', '1687967605')]),
            telegramStub,
        );
        expect(model.getDealFieldBitrixIdByCode('contract_end')).toBe(
            'UF_CRM_1687967605',
        );
    });

    it('ненастроенное поле → пустая строка', () => {
        const model = new PortalModel(makePortal([]), telegramStub);
        expect(model.getDealFieldBitrixIdByCode('contract_type')).toBe('');
    });

    it('getFieldBitrixId нормализует так же', () => {
        const model = new PortalModel(makePortal([]), telegramStub);
        expect(
            model.getFieldBitrixId(
                makeField('op_client_type', 'OP_CLIENT_TYPE'),
            ),
        ).toBe('UF_CRM_OP_CLIENT_TYPE');
        expect(
            model.getFieldBitrixId(
                makeField('op_client_type', 'UF_CRM_OP_CLIENT_TYPE'),
            ),
        ).toBe('UF_CRM_OP_CLIENT_TYPE');
    });
});

describe('PortalModel: группа задач обзвона', () => {
    const withGroup = (group: unknown): PortalModel =>
        new PortalModel(
            {
                ...makePortal([]),
                bitrixCallingTasksGroup: group,
            } as unknown as IPortal,
            telegramStub,
        );

    it('задана явно — её id и в getSalesTaskGroupId, и в getConfiguredSalesTaskGroupId', () => {
        const model = withGroup({ bitrixId: 7 });
        expect(model.getSalesTaskGroupId()).toBe(7);
        expect(model.getConfiguredSalesTaskGroupId()).toBe(7);
    });

    it('не задана — getSalesTaskGroupId по-прежнему 41, getConfiguredSalesTaskGroupId — undefined', () => {
        const model = withGroup(undefined);
        expect(model.getSalesTaskGroupId()).toBe(41);
        expect(model.getConfiguredSalesTaskGroupId()).toBeUndefined();
    });

    it('группа без годного id — не задана', () => {
        expect(
            withGroup({ bitrixId: 0 }).getConfiguredSalesTaskGroupId(),
        ).toBeUndefined();
        expect(withGroup({}).getConfiguredSalesTaskGroupId()).toBeUndefined();
    });
});

describe('PortalModel: группы задач отдела сервиса', () => {
    const portal = (overrides: Partial<IPortal>): PortalModel =>
        new PortalModel({ ...makePortal([]), ...overrides }, telegramStub);

    it('«ОС Звонки» — назначенная в админке, продажи её не заменяют', () => {
        const callingGroups = [
            { group: 'sales', bitrixId: 41 },
            { group: 'service', bitrixId: 45 },
        ] as IPortal['callingGroups'];

        expect(
            portal({ callingGroups }).getCallingGroupByCode('service')
                ?.bitrixId,
        ).toBe(45);
        expect(portal({}).getCallingGroupByCode('service')).toBeUndefined();
    });

    it.each([
        ['gsr.bitrix24.ru', 9],
        ['april-garant.bitrix24.ru', 34],
        ['client.bitrix24.ru', undefined],
    ])('сигналы без настройки: %s — %s', (domain, expected) => {
        expect(portal({ domain }).getServiceSignalTaskGroupId()).toBe(expected);
    });
});

describe('PortalModel: поиск смарта', () => {
    const smarts = [
        { type: 'base_report', name: 'service_month', entityTypeId: 170 },
        { type: 'service_act', name: 'service_act', entityTypeId: 1044 },
    ];
    const model = new PortalModel(
        { smarts } as unknown as IPortal,
        telegramStub,
    );

    it('смарт с общим типом находится по имени', () => {
        expect(model.getSmartByName('service_month')?.entityTypeId).toBe(170);
    });

    it('смарта с таким именем нет', () => {
        expect(model.getSmartByName('base_report')).toBeUndefined();
    });
});
