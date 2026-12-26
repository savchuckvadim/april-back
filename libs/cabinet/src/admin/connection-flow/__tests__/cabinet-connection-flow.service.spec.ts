import { NotFoundException } from '@nestjs/common';
import {
    COMPONENT_REASON_AWAITING_APPROVAL,
    MarketplaceComponentType,
} from '@lib/marketplace-core';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { CabinetContext } from '../../../domain/cabinet-context';
import { CabinetConnectionFlowService } from '../cabinet-connection-flow.service';
import { ConnectionFlowSources } from '../connection-flow-facts.builder';
import {
    CONNECTION_FLOW_STEPS,
    ConnectionFlow,
} from '../connection-flow.constants';
import {
    component,
    connectedPortal,
    DAY,
    freshPortal,
    installRow,
    invitedOwner,
    member,
    portalRow,
    readerOf,
    settingsOf,
    widgetCatalog,
} from './connection-flow.fixture';

const ctxOf = (domain: string | null = 'company.bitrix24.ru') =>
    ({
        subject: { kind: 'platform', login: 'admin' },
        portal: {
            id: 12n,
            domain,
            memberId: 'member-1',
            clientId: 5n,
            approvalStatus: 'approved',
        },
        level: 'platform',
        membership: null,
    }) as unknown as CabinetContext;

function setup(
    sources: ConnectionFlowSources | null,
    widgets = widgetCatalog(),
) {
    const { reader } = readerOf(sources ? [sources] : [], widgets);
    const settings = { save: jest.fn().mockResolvedValue({}) };
    const service = new CabinetConnectionFlowService(
        reader,
        settings as unknown as PortalAppSettingsService,
    );
    return { service, settings };
}

const statusesOf = (flow: ConnectionFlow): Record<string, string> =>
    Object.fromEntries(flow.steps.map(step => [step.code, step.status]));

const stepOf = (flow: ConnectionFlow, code: string) =>
    flow.steps.find(step => step.code === code);

describe('CabinetConnectionFlowService (мастер подключения портала)', () => {
    it('подключённый портал: девять шагов по порядку сделаны, у каждого строка и подсказка', async () => {
        const { service } = setup(connectedPortal());

        const flow = await service.flow(ctxOf());

        expect(flow).toMatchObject({
            portalId: 12,
            domain: 'company.bitrix24.ru',
            client: { id: 5, name: 'ООО Ромашка' },
            origin: 'self_installed',
            approval: 'approved',
        });
        expect(flow.steps.map(step => step.code)).toEqual([
            'client',
            'owner',
            'webhook',
            'app_keys',
            'install',
            'employees',
            'widgets',
            'entities',
            'auth_mode',
        ]);
        expect(flow.steps.map(step => step.code)).toEqual([
            ...CONNECTION_FLOW_STEPS,
        ]);
        expect(flow.steps.every(step => step.status === 'done')).toBe(true);
        expect(flow.steps.some(step => step.waiting)).toBe(false);
        for (const step of flow.steps) {
            expect(step.title.length).toBeGreaterThan(5);
            expect(step.summary.length).toBeGreaterThan(5);
            expect(step.hint.length).toBeGreaterThan(5);
        }
        expect(stepOf(flow, 'install')?.summary).toBe(
            'Установлено 12.12.2026 14:30, токен обновлён 12.12.2026 14:30.',
        );
    });

    it('в ответе нет лишних полей сводки', async () => {
        const { service } = setup(connectedPortal());

        expect(Object.keys(await service.flow(ctxOf())).sort()).toEqual([
            'approval',
            'client',
            'domain',
            'origin',
            'portalId',
            'steps',
        ]);
    });

    it('только что заведённый портал: всё «нужно сделать», владелец ждёт организацию', async () => {
        const { service } = setup(freshPortal());

        const flow = await service.flow(ctxOf());

        expect(flow).toMatchObject({
            client: null,
            origin: 'manual',
            approval: 'not_required',
        });
        expect(statusesOf(flow)).toEqual({
            client: 'todo',
            owner: 'blocked',
            webhook: 'todo',
            app_keys: 'todo',
            install: 'todo',
            employees: 'todo',
            widgets: 'todo',
            entities: 'todo',
            auth_mode: 'todo',
        });
    });

    it('владелец не подтвердил почту — ждёт только его шаг, остальные сделаны', async () => {
        const { service } = setup(
            connectedPortal({ members: [invitedOwner(), member('member')] }),
        );

        const { steps } = await service.flow(ctxOf());

        const notDone = steps.filter(step => step.status !== 'done');
        expect(notDone).toHaveLength(1);
        expect(notDone[0]).toMatchObject({
            code: 'owner',
            status: 'warn',
            waiting: true,
        });
    });

    it('портал на приложении без вебхука — оговорка, а не «нужно сделать»', async () => {
        const { service } = setup(connectedPortal({ nestKey: null }));
        expect(statusesOf(await service.flow(ctxOf())).webhook).toBe('warn');
    });

    it.each([
        [
            'приложение не установлено',
            { nestKey: null, install: installRow({ uninstalled_at: DAY }) },
        ],
        [
            'режим «авто», а не явно приложение',
            { nestKey: null, settings: settingsOf() },
        ],
    ])('вебхука нет, %s — нужно сделать', async (_name, patch) => {
        const { service } = setup(connectedPortal(patch));
        expect(statusesOf(await service.flow(ctxOf())).webhook).toBe('todo');
    });

    it('ждёт одобрения, виджеты стоят не все, токен не обновился — строки без внутренних кодов', async () => {
        const { service } = setup(
            connectedPortal({
                portal: portalRow({ approval_status: 'pending' }),
                app: {
                    keys: { set: true, updatedAt: DAY },
                    lastRefresh: { at: DAY, ok: false },
                },
                settings: settingsOf({
                    appWidgets: 'report-sales,event-sales',
                    bitrixAuthMode: 'webhook',
                }),
                components: [
                    component(
                        MarketplaceComponentType.PLACEMENT,
                        'LEFT_MENU:report-sales',
                    ),
                    component(
                        MarketplaceComponentType.PLACEMENT,
                        'CRM_DEAL_DETAIL_TAB:event-sales',
                        'error',
                        'bitrix_error',
                    ),
                    component(
                        MarketplaceComponentType.PBX_ENTITIES,
                        '',
                        'pending',
                        COMPONENT_REASON_AWAITING_APPROVAL,
                    ),
                ],
            }),
        );

        const flow = await service.flow(ctxOf());

        expect(flow.approval).toBe('pending');
        expect(statusesOf(flow)).toMatchObject({
            install: 'warn',
            widgets: 'warn',
            entities: 'blocked',
            auth_mode: 'todo',
        });
        expect(stepOf(flow, 'widgets')?.summary).toBe(
            'Виджетов выбрано: 2, мест встройки стоит: 1 из 7.',
        );
        for (const step of flow.steps) {
            expect(`${step.summary} ${step.hint}`).not.toMatch(
                /awaiting_approval|bitrix_error|nestKey|app_widgets|pbx_entities|Marketplace|Settings/,
            );
        }
    });

    it('места виджета из админки: сводка считает по действующему каталогу', async () => {
        const { service } = setup(
            connectedPortal(),
            widgetCatalog({
                MARKETPLACE_WIDGET_PLACES_REPORT_SALES:
                    'LEFT_MENU, TASK_VIEW_TAB',
            }),
        );

        const step = stepOf(await service.flow(ctxOf()), 'widgets');

        expect(step?.status).toBe('warn');
        expect(step?.summary).toBe(
            'Виджетов выбрано: 1, мест встройки стоит: 1 из 2.',
        );
    });

    it('удалённое приложение: сущности и виджеты ждут установки, OAuth — оговорка', async () => {
        const { service } = setup(
            connectedPortal({ install: installRow({ uninstalled_at: DAY }) }),
        );

        expect(statusesOf(await service.flow(ctxOf()))).toMatchObject({
            install: 'todo',
            entities: 'blocked',
            widgets: 'blocked',
            auth_mode: 'warn',
        });
    });

    it('портала нет в базе — 404', async () => {
        const { service } = setup(null);
        await expect(service.flow(ctxOf())).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });

    describe('отметка «поля и смарт-процессы установлены»', () => {
        it.each([true, false])(
            'сохраняется настройкой портала (%s), в ответе — свежие шаги',
            async done => {
                const { service, settings } = setup({
                    ...freshPortal(),
                    settings: settingsOf({ entitiesInstalledManually: done }),
                });

                const flow = await service.markEntities(ctxOf(), done);

                expect(settings.save).toHaveBeenCalledWith(
                    12,
                    EnumPortalAppCode.portal,
                    { entitiesInstalledManually: done },
                );
                expect(statusesOf(flow).entities).toBe(done ? 'done' : 'todo');
            },
        );

        it('у портала нет домена — понятная ошибка ввода, ничего не пишем', async () => {
            const { service, settings } = setup(freshPortal({ domain: null }));

            await expect(
                service.markEntities(ctxOf(null), true),
            ).rejects.toBeInstanceOf(UserInputException);
            expect(settings.save).not.toHaveBeenCalled();
        });

        it('портал без домена: сами шаги при этом открываются', async () => {
            const { service } = setup(freshPortal({ domain: null }));
            expect((await service.flow(ctxOf(null))).steps).toHaveLength(9);
        });
    });
});
