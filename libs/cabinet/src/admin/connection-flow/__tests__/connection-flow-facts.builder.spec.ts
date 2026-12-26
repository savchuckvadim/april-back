import {
    MARKETPLACE_INSTALL_STATUS,
    MarketplaceComponentType,
    PORTAL_APPROVAL_STATUS,
} from '@lib/marketplace-core';
import {
    connectionApprovalOf,
    connectionOriginOf,
    ConnectionFlowSources,
    toConnectionFlowFacts,
} from '../connection-flow-facts.builder';
import { ConnectionFlowFacts } from '../connection-flow.facts';
import {
    component,
    connectedPortal,
    DAY,
    freshPortal,
    installRow,
    invitedOwner,
    member,
    portalRow,
    settingsOf,
    widgetCatalog,
} from './connection-flow.fixture';

const factsOf = async (
    sources: ConnectionFlowSources,
): Promise<ConnectionFlowFacts> =>
    toConnectionFlowFacts(sources, await widgetCatalog().catalog());

describe('строки базы → факты подключения', () => {
    it('источник портала: установка приложения или заведён вручную', () => {
        expect(connectionOriginOf('marketplace')).toBe('self_installed');
        expect(connectionOriginOf('legacy')).toBe('manual');
        expect(connectionOriginOf('')).toBe('manual');
    });

    it('допуск: пусто — не нужен, незнакомый статус — ждёт решения', () => {
        expect(connectionApprovalOf(null)).toBe('not_required');
        expect(connectionApprovalOf('approved')).toBe('approved');
        expect(connectionApprovalOf('blocked')).toBe('blocked');
        expect(connectionApprovalOf('pending')).toBe('pending');
        expect(connectionApprovalOf('something')).toBe('pending');
    });

    it('подключённый портал: клиент, владелец, вебхук, виджеты', async () => {
        const facts = await factsOf(connectedPortal());

        expect(facts.portal).toEqual({
            portalId: 12,
            domain: 'company.bitrix24.ru',
            client: { id: 5, name: 'ООО Ромашка' },
            origin: 'self_installed',
            approval: 'approved',
            updatedAt: DAY,
        });
        expect(facts.owner).toEqual({
            name: 'Петрова Анна',
            email: 'anna@example.ru',
            emailVerified: true,
            hasPassword: true,
            linked: true,
        });
        expect(facts.webhook).toEqual({ set: true, looksLikeWebhook: true });
        expect(facts.widgets).toEqual({
            selected: 1,
            expected: ['LEFT_MENU:report-sales'],
            installed: ['LEFT_MENU:report-sales'],
        });
        expect(facts.authMode).toEqual({ mode: 'app', stored: true });
        expect(facts.entities).toEqual({
            kind: 'component',
            status: 'installed',
            reasonCode: null,
        });
    });

    it('новый портал: всё пусто, режим — по умолчанию', async () => {
        const facts = await factsOf(freshPortal());

        expect(facts.portal.client).toBeNull();
        expect(facts.portal.origin).toBe('manual');
        expect(facts.portal.approval).toBe('not_required');
        expect(facts.owner).toBeNull();
        expect(facts.install.active).toBe(false);
        expect(facts.authMode).toEqual({ mode: 'auto', stored: false });
        expect(facts.entities).toEqual({ kind: 'legacy', marked: false });
    });

    it('владелец ещё не открыл письмо; без связи с Битрикс24', async () => {
        const facts = await factsOf(
            connectedPortal({
                members: [
                    member('member'),
                    { ...invitedOwner(), bitrixUserId: null },
                ],
            }),
        );
        expect(facts.owner).toMatchObject({
            emailVerified: false,
            hasPassword: false,
            linked: false,
        });
        expect(JSON.stringify(facts.owner)).not.toContain('unusable');
    });

    it('сотрудники: владелец входит в счёт, но сам по себе не «сотрудники»', async () => {
        const onlyOwner = await factsOf(
            connectedPortal({ members: [member('owner')] }),
        );
        expect(onlyOwner.employees).toEqual({
            total: 1,
            unlinked: 0,
            besidesOwner: false,
        });

        const team = await factsOf(
            connectedPortal({
                members: [
                    member('owner'),
                    member('member', { bitrixUserId: null }),
                    member('member'),
                ],
            }),
        );
        expect(team.employees).toEqual({
            total: 3,
            unlinked: 1,
            besidesOwner: true,
        });
    });

    it('ошибка установки: этап передаётся, у успешной ошибки нет', async () => {
        const failed = await factsOf(
            connectedPortal({
                install: installRow({
                    install_status: MARKETPLACE_INSTALL_STATUS.ERROR,
                    error_step: 'events',
                }),
            }),
        );
        expect(failed.install.failure).toEqual({ step: 'events' });

        const fine = await factsOf(
            connectedPortal({ install: installRow({ error_step: 'events' }) }),
        );
        expect(fine.install.failure).toBeNull();
    });

    it('удалённое приложение: установка не действует, её компоненты не считаются', async () => {
        const facts = await factsOf(
            connectedPortal({ install: installRow({ uninstalled_at: DAY }) }),
        );
        expect(facts.install).toMatchObject({
            active: false,
            uninstalledAt: DAY,
        });
        expect(facts.widgets.installed).toEqual([]);
        expect(facts.entities).toEqual({ kind: 'not_installed' });
    });

    it('виджет с ошибкой не считается стоящим', async () => {
        const facts = await factsOf(
            connectedPortal({
                components: [
                    component(
                        MarketplaceComponentType.PLACEMENT,
                        'LEFT_MENU:report-sales',
                        'error',
                        'bitrix_error',
                    ),
                ],
            }),
        );
        expect(facts.widgets.installed).toEqual([]);
    });

    it('выбранные виджеты по одному: сколько мест нужно и сколько стоит', async () => {
        const facts = await factsOf(
            connectedPortal({
                settings: settingsOf({
                    appWidgets: 'event-sales, report-sales',
                }),
                components: [
                    component(
                        MarketplaceComponentType.PLACEMENT,
                        'CRM_DEAL_DETAIL_TAB:event-sales',
                    ),
                    component(
                        MarketplaceComponentType.PLACEMENT,
                        'TASK_VIEW_TAB:event-sales',
                        'error',
                    ),
                    component(
                        MarketplaceComponentType.PLACEMENT,
                        'LEFT_MENU:report-sales',
                    ),
                ],
            }),
        );
        expect(facts.chosenWidgets).toEqual([
            { code: 'event-sales', expected: 6, standing: 1 },
            { code: 'report-sales', expected: 1, standing: 1 },
        ]);
        expect((await factsOf(freshPortal())).chosenWidgets).toEqual([]);
    });

    it('включённые части: незнакомые коды отброшены, не задано — ни одной', async () => {
        const facts = await factsOf(
            connectedPortal({
                settings: settingsOf({ enabledParts: 'service, unknown' }),
            }),
        );
        expect(facts.enabledParts).toEqual(['service']);
        expect((await factsOf(freshPortal())).enabledParts).toEqual([]);
    });

    describe('сущности', () => {
        const marked = settingsOf({ entitiesInstalledManually: true });

        it('портал заведён вручную: решает отметка, даже если приложение удалено', async () => {
            const manual = portalRow({
                source: 'legacy',
                approval_status: null,
            });
            expect(
                (
                    await factsOf(
                        connectedPortal({ portal: manual, settings: marked }),
                    )
                ).entities,
            ).toEqual({ kind: 'legacy', marked: true });
            expect(
                (
                    await factsOf(
                        connectedPortal({
                            portal: manual,
                            install: installRow({ uninstalled_at: DAY }),
                        }),
                    )
                ).entities,
            ).toEqual({ kind: 'legacy', marked: false });
        });

        it('портал из установки: отметка не влияет, решают статусы', async () => {
            const facts = await factsOf(
                connectedPortal({ components: [], settings: marked }),
            );
            expect(facts.entities).toEqual({
                kind: 'component',
                status: null,
                reasonCode: null,
            });
        });

        it('у каждой части свой статус; шаг мастера — по отделу продаж', async () => {
            const service = {
                ...component(
                    MarketplaceComponentType.PBX_ENTITIES,
                    '',
                    'error',
                ),
                product_code: 'service',
            };
            const facts = await factsOf(
                connectedPortal({
                    components: [service, ...connectedPortal().components],
                }),
            );
            expect(facts.entitiesByPart).toEqual({
                sales: {
                    kind: 'component',
                    status: 'installed',
                    reasonCode: null,
                },
                service: {
                    kind: 'component',
                    status: 'error',
                    reasonCode: null,
                },
            });
            expect(facts.entities).toEqual(facts.entitiesByPart.sales);
        });

        it('портал отключён', async () => {
            const facts = await factsOf(
                connectedPortal({
                    portal: portalRow({
                        approval_status: PORTAL_APPROVAL_STATUS.BLOCKED,
                    }),
                }),
            );
            expect(facts.portal.approval).toBe('blocked');
            expect(facts.entities).toEqual({ kind: 'blocked' });
        });
    });
});
