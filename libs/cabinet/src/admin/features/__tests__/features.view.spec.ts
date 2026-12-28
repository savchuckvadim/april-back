import {
    COMPONENT_REASON_AWAITING_APPROVAL,
    MarketplaceComponentType,
    PORTAL_APPROVAL_STATUS,
} from '@lib/marketplace-core';
import {
    APP_FEATURE_CODES,
    EnumPortalAppCode,
    type PortalAppSettingsRecord,
} from '@lib/portal-lib/store/app-settings';
import type { ConnectionFlowSources } from '../../connection-flow/connection-flow-facts.builder';
import {
    component,
    connectedPortal,
    DAY,
    freshPortal,
    installRow,
    portalRow,
    settingsOf,
} from '../../connection-flow/__tests__/connection-flow.fixture';
import {
    FEATURE_REQUIREMENT_KINDS,
    type FeatureRequirementStatus,
    type FeatureStatus,
    type PortalFeatures,
} from '../features.constants';
import { buildPortalFeatures, featureStatusOf } from '../features.view';
import {
    factsOf,
    featureOf,
    requirementsOf,
    settingRows,
} from './features.fixture';

const build = async (
    sources: ConnectionFlowSources,
    settings: PortalAppSettingsRecord[] = [],
): Promise<PortalFeatures> =>
    buildPortalFeatures(await factsOf(sources), settings);

const entitiesComponent = (status: string, reason: string | null = null) =>
    component(MarketplaceComponentType.PBX_ENTITIES, '', status, reason);

describe('состояние возможности по требованиям', () => {
    it.each<[FeatureStatus, FeatureRequirementStatus[]]>([
        ['ready', ['ok', 'ok']],
        ['ready', ['ok', 'unknown']],
        ['partial', ['ok', 'todo']],
        ['partial', ['unknown', 'todo', 'ok']],
        ['off', ['todo', 'todo']],
        ['off', ['todo', 'unknown']],
        ['unknown', ['unknown', 'unknown']],
        ['unknown', []],
    ])('%s: %j', (expected, statuses) => {
        expect(featureStatusOf(statuses.map(status => ({ status })))).toBe(
            expected,
        );
    });
});

describe('возможности портала', () => {
    it('все возможности реестра по порядку, установка — заглушка', async () => {
        const portal = await build(connectedPortal());

        expect(portal.features.map(feature => feature.code)).toEqual([
            ...APP_FEATURE_CODES,
        ]);
        for (const feature of portal.features) {
            expect(feature.install).toEqual({
                available: false,
                note: 'Установка одной кнопкой появится позже',
            });
        }
    });

    it('четыре состояния на одном портале', async () => {
        const settings = settingRows({
            [EnumPortalAppCode.eventSales]: { xo_rescue_enabled: true },
        });
        const portal = await build(connectedPortal(), settings);

        // Виджет и поля стоят, о настройках по базе не видно.
        expect(featureOf(portal, 'sales_kpi_report').status).toBe('ready');
        expect(featureOf(portal, 'xo_rescue').status).toBe('ready');
        // Поля стоят, возможность выключена.
        expect(featureOf(portal, 'lead_sla').status).toBe('partial');
        // Поля не нужны, выключено.
        expect(featureOf(portal, 'period_digest').status).toBe('off');

        // Записей об установке нет — поля считаются непоставленными.
        const silent = await build(connectedPortal({ components: [] }));
        expect(featureOf(silent, 'data_import').status).toBe('off');
    });

    it('требования идут по порядку: виджеты, настройки, поля', async () => {
        const portal = await build(connectedPortal());

        for (const { requirements } of portal.features) {
            const order = requirements.map(item =>
                FEATURE_REQUIREMENT_KINDS.indexOf(item.kind),
            );
            expect(order).toEqual([...order].sort((a, b) => a - b));
        }
        expect(
            featureOf(portal, 'sales_konstructor').requirements.map(
                item => item.title,
            ),
        ).toEqual([
            'Виджет «Гарант КП»',
            'Настройки: Конструктор КП: возможности',
            'Настройки: Предупреждения о составе комплекта',
            'Настройки: Поставка: передача в отдел сервиса',
            'Настройки: Счета: журнал, вкладка и оплаты из 1С',
            'Настройки: Реквизиты клиента по ИНН и БИК (DaData)',
            'Настройки: Ссылка на оплату счёта (СБП, физлица)',
            'Поля и списки отдела продаж',
        ]);
    });

    it('тексты — без внутренних кодов, ссылки — в карточку этого портала', async () => {
        for (const sources of [connectedPortal(), freshPortal()]) {
            const { features } = await build(sources);
            for (const item of features.flatMap(one => one.requirements)) {
                expect(
                    `${item.title} ${item.detail} ${item.link?.title}`,
                ).not.toMatch(/[a-z]+_[a-z_]+/);
                expect(item.link?.href).toMatch(/^\/portal\/12\//);
            }
        }
    });

    describe('виджет', () => {
        const LINK = {
            title: 'Подключение: шаг «Виджеты на портале»',
            href: '/portal/12/connection?step=widgets',
        };

        it('в списке и стоит на всех местах — сделано', async () => {
            const portal = await build(connectedPortal());
            expect(
                requirementsOf(portal, 'sales_kpi_report', 'widget'),
            ).toEqual([
                {
                    kind: 'widget',
                    title: 'Виджет «ОП KPI Отчёт»',
                    status: 'ok',
                    detail: null,
                    link: LINK,
                },
            ]);
        });

        it('нет в списке портала — сделать', async () => {
            const portal = await build(connectedPortal());
            expect(requirementsOf(portal, 'sales_calls', 'widget')).toEqual([
                {
                    kind: 'widget',
                    title: 'Виджет «ОП Звонки»',
                    status: 'todo',
                    detail: 'не отмечен в списке виджетов портала',
                    link: LINK,
                },
            ]);
        });

        it.each<[string[], string]>([
            [[], 'отмечен в списке, но на портале не стоит'],
            [['CRM_DEAL_DETAIL_TAB'], 'стоит мест встройки: 1 из 6'],
        ])(
            'в списке, но стоит не весь: %j — сделать',
            async (places, detail) => {
                const portal = await build(
                    connectedPortal({
                        settings: settingsOf({ appWidgets: 'event-sales' }),
                        components: places.map(place =>
                            component(
                                MarketplaceComponentType.PLACEMENT,
                                `${place}:event-sales`,
                            ),
                        ),
                    }),
                );
                expect(
                    requirementsOf(portal, 'sales_calls', 'widget'),
                ).toMatchObject([{ status: 'todo', detail }]);
            },
        );

        it('приложение удалено — сделать, даже если виджет в списке', async () => {
            const portal = await build(
                connectedPortal({
                    install: installRow({ uninstalled_at: DAY }),
                }),
            );
            expect(
                requirementsOf(portal, 'sales_kpi_report', 'widget'),
            ).toMatchObject([
                {
                    status: 'todo',
                    detail: 'приложение April не установлено на портале',
                },
            ]);
        });

        it('в каталоге нет мест встройки — сравнить не с чем', async () => {
            const facts = await factsOf(connectedPortal());
            const portal = buildPortalFeatures(
                {
                    ...facts,
                    chosenWidgets: [
                        { code: 'report-sales', expected: 0, standing: 0 },
                    ],
                },
                [],
            );
            expect(
                requirementsOf(portal, 'sales_kpi_report', 'widget'),
            ).toMatchObject([{ status: 'unknown' }]);
        });
    });

    describe('настройки', () => {
        const settingsState = async (value?: unknown) => {
            const portal = await build(
                connectedPortal(),
                value === undefined
                    ? []
                    : settingRows({
                          [EnumPortalAppCode.eventSales]: {
                              xo_rescue_enabled: value,
                          },
                      }),
            );
            return requirementsOf(portal, 'xo_rescue', 'settings');
        };

        it('переключатель включён — сделано, ссылка — на раздел группы', async () => {
            expect(await settingsState(true)).toEqual([
                {
                    kind: 'settings',
                    title: 'Настройки: Подстраховка ХО',
                    status: 'ok',
                    detail: null,
                    link: {
                        title: 'Настройки портала',
                        href: '/portal/12/app-settings#group-xo_rescue',
                    },
                },
            ]);
        });

        it.each([
            ['сохранено «нет»', false],
            ['не сохранено — действует умолчание', undefined],
            ['сохранено не «да / нет»', 'yes'],
        ])('%s — выключено', async (_name, value) => {
            expect(await settingsState(value)).toMatchObject([
                { status: 'todo', detail: 'выключено' },
            ]);
        });

        it('переключателя нет — по базе не видно', async () => {
            const portal = await build(connectedPortal());
            const found = requirementsOf(portal, 'cold_calls', 'settings');
            expect(found.map(item => item.status)).toEqual([
                'unknown',
                'unknown',
            ]);
        });

        it('групп несколько — решает та, где лежит переключатель', async () => {
            const portal = await build(
                connectedPortal(),
                settingRows({
                    [EnumPortalAppCode.kpiSales]: {
                        ai_analytics_enabled: true,
                    },
                }),
            );
            expect(
                requirementsOf(portal, 'ai_analytics', 'settings').map(item => [
                    item.title,
                    item.status,
                ]),
            ).toEqual([
                ['Настройки: AI-аналитика: включение и рассылки', 'ok'],
                ['Настройки: AI-аналитика: сотрудники и цели', 'unknown'],
                ['Настройки: AI-аналитика: модель и данные', 'unknown'],
            ]);
        });

        it('код настройки ищется в своём приложении', async () => {
            const portal = await build(
                connectedPortal(),
                settingRows({
                    [EnumPortalAppCode.kpiSales]: { xo_rescue_enabled: true },
                }),
            );
            expect(
                requirementsOf(portal, 'xo_rescue', 'settings'),
            ).toMatchObject([{ status: 'todo' }]);
        });
    });

    describe('поля и списки', () => {
        const entitiesState = async (sources: ConnectionFlowSources) => {
            const portal = await build(sources);
            const [sales] = requirementsOf(portal, 'sales_calls', 'entities');
            const [service] = requirementsOf(
                portal,
                'service_calls',
                'entities',
            );
            return { sales, service };
        };

        it('установлены приложением — сделано только у своей части', async () => {
            const { sales, service } = await entitiesState(connectedPortal());
            expect(sales).toEqual({
                kind: 'entities',
                title: 'Поля и списки отдела продаж',
                status: 'ok',
                detail: null,
                link: {
                    title: 'Поля и сущности портала',
                    href: '/portal/12/pbx',
                },
            });
            // У сервиса установка не проходила: «готово» по умолчанию не ставим.
            expect(service).toMatchObject({
                title: 'Поля и списки отдела сервиса',
                status: 'todo',
                detail: 'в журнале установки записи нет',
            });
        });

        it.each([
            ['error', null],
            ['installing', null],
            ['pending', COMPONENT_REASON_AWAITING_APPROVAL],
        ])('установка в состоянии %s — сделать', async (status, reason) => {
            const { sales } = await entitiesState(
                connectedPortal({
                    components: [entitiesComponent(status, reason)],
                }),
            );
            expect(sales).toMatchObject({
                status: 'todo',
                detail: 'установка не завершена',
            });
        });

        it('портал заведён вручную: решает отметка, одна на обе части', async () => {
            const marked = await entitiesState({
                ...freshPortal(),
                settings: settingsOf({ entitiesInstalledManually: true }),
            });
            for (const item of [marked.sales, marked.service]) {
                expect(item).toMatchObject({
                    status: 'ok',
                    detail: 'поставлено вручную',
                });
            }
            const unmarked = await entitiesState(freshPortal());
            expect(unmarked.sales.status).toBe('todo');
            expect(unmarked.service.status).toBe('todo');
        });

        it('приложение удалено или портал отключён — сделать', async () => {
            const removed = await entitiesState(
                connectedPortal({
                    install: installRow({ uninstalled_at: DAY }),
                }),
            );
            expect(removed.sales).toMatchObject({
                status: 'todo',
                detail: 'приложение April не установлено на портале',
            });
            const blocked = await entitiesState(
                connectedPortal({
                    portal: portalRow({
                        approval_status: PORTAL_APPROVAL_STATUS.BLOCKED,
                    }),
                }),
            );
            expect(blocked.sales).toMatchObject({
                status: 'todo',
                detail: 'портал отключён от сервиса April',
            });
        });

        it('не нужны — требования нет', async () => {
            const portal = await build(connectedPortal());
            expect(requirementsOf(portal, 'period_digest', 'entities')).toEqual(
                [],
            );
        });
    });

    it('часть выключена — пометка у части, состояния возможностей те же', async () => {
        const portalWith = (enabledParts: string) =>
            build(
                connectedPortal({
                    settings: settingsOf({
                        appWidgets: 'report-sales',
                        enabledParts,
                    }),
                }),
            );
        const both = await portalWith('sales,service');
        const onlySales = await portalWith('sales');

        expect(both.parts).toEqual([
            { code: 'sales', title: 'Отдел продаж', enabled: true },
            { code: 'service', title: 'Отдел сервиса', enabled: true },
        ]);
        expect(onlySales.parts.map(part => part.enabled)).toEqual([
            true,
            false,
        ]);
        expect(onlySales.features).toEqual(both.features);
    });

    it('рассылки: у своей возможности и сколько людей их получает', async () => {
        const portal = await build(
            connectedPortal(),
            settingRows({
                [EnumPortalAppCode.kpiSales]: {
                    ai_analytics_rop_user_ids: '1, 42, 1',
                },
                [EnumPortalAppCode.eventSales]: {
                    deal_audit_digest_user_ids: '7',
                },
            }),
        );

        expect(
            featureOf(portal, 'ai_analytics').recipients.map(list => [
                list.code,
                list.count,
            ]),
        ).toEqual([
            ['owner_report', 0],
            ['calls_rop', 2],
            ['calls_digest_all', 0],
        ]);
        expect(featureOf(portal, 'deal_audit').recipients).toEqual([
            {
                code: 'deal_audit',
                title: 'Аудит сделок: общая сводка',
                count: 1,
            },
        ]);
        expect(featureOf(portal, 'sales_calls').recipients).toEqual([]);
    });
});
