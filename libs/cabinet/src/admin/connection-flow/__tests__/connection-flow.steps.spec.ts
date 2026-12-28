import {
    COMPONENT_REASON_AWAITING_APPROVAL,
    MARKETPLACE_INSTALL_ERROR_STEPS,
} from '@lib/marketplace-core';
import {
    authModeStep,
    entitiesStep,
    widgetsStep,
} from '../connection-flow-app.steps';
import {
    clientStep,
    employeesStep,
    ownerStep,
} from '../connection-flow-people.steps';
import {
    appKeysStep,
    installStep,
    webhookStep,
} from '../connection-flow-portal.steps';
import {
    ConnectionFlowFacts,
    InstallFacts,
    OwnerFacts,
} from '../connection-flow.facts';
import { moscowDateTime } from '../connection-flow.format';

const AT = new Date('2026-12-15T07:05:00Z');
const CLIENT = { id: 6, name: 'ООО Ромашка' };

describe('шаги мастера подключения портала', () => {
    it('время — по Москве, без ICU', () => {
        expect(moscowDateTime(AT)).toBe('15.12.2026 10:05');
        expect(moscowDateTime(new Date('2026-12-31T22:00:00Z'))).toBe(
            '01.01.2027 01:00',
        );
    });

    describe('клиент и портал', () => {
        it('не привязан — сделать', () => {
            const step = clientStep(null);
            expect(step.status).toBe('todo');
            expect(step.hint).toContain('в этом шаге');
        });

        it('привязан — сделано, с названием организации', () => {
            const step = clientStep(CLIENT);
            expect(step.status).toBe('done');
            expect(step.summary).toBe(
                'Портал привязан к организации «ООО Ромашка».',
            );
        });
    });

    describe('владелец кабинета', () => {
        const owner: OwnerFacts = {
            name: 'Петрова Анна',
            email: 'anna@example.ru',
            emailVerified: true,
            hasPassword: true,
            linked: true,
        };

        it('нет организации — пока нельзя, отсылка к шагу «Клиент и портал»', () => {
            const step = ownerStep(null, null);
            expect(step.status).toBe('blocked');
            expect(step.waiting).toBe(false);
            expect(step.hint).toContain('«Клиент и портал»');
        });

        it('владелец не назначен — сделать, ждать некого', () => {
            const step = ownerStep(CLIENT, null);
            expect(step.status).toBe('todo');
            expect(step.waiting).toBe(false);
            expect(step.hint).toContain('в этом шаге');
        });

        it('почта подтверждена — сделано, с именем', () => {
            const step = ownerStep(CLIENT, owner);
            expect(step.status).toBe('done');
            expect(step.waiting).toBe(false);
            expect(step.summary).toBe('Владелец кабинета — Петрова Анна.');
            expect(step.hint).toContain('Ничего делать не нужно');
        });

        it('подтверждена, но связи с Битрикс24 нет — сделано, в подсказке — что связать', () => {
            const step = ownerStep(CLIENT, { ...owner, linked: false });
            expect(step.status).toBe('done');
            expect(step.waiting).toBe(false);
            expect(step.hint).toContain('не связан с пользователем Битрикс24');
            expect(step.hint).toContain('в этом шаге');
        });

        it.each([
            ['пароля ещё нет', false, 'задаст пароль'],
            ['пароль уже есть', true, 'нажмёт «Подтвердить»'],
        ])(
            'почта не подтверждена, %s — оговорка, ждём человека, остальные шаги не держит',
            (_name, hasPassword, byPerson) => {
                const step = ownerStep(CLIENT, {
                    ...owner,
                    emailVerified: false,
                    hasPassword,
                });
                expect(step.status).toBe('warn');
                expect(step.waiting).toBe(true);
                expect(step.summary).toBe(
                    'Владелец кабинета — Петрова Анна, почта anna@example.ru не подтверждена.',
                );
                expect(step.hint).toContain(byPerson);
                expect(step.hint).toContain('можно в этом шаге');
                expect(step.hint).toContain('Остальные шаги');
            },
        );

        it('у учётки нет адреса — строка без пустого места', () => {
            expect(
                ownerStep(CLIENT, {
                    ...owner,
                    email: null,
                    emailVerified: false,
                }).summary,
            ).toBe('Владелец кабинета — Петрова Анна, почта не подтверждена.');
        });
    });

    describe('вебхук', () => {
        const none = { set: false, looksLikeWebhook: false };

        it('нет — сделать: вставить в этом шаге и проверить', () => {
            const step = webhookStep(none, false);
            expect(step.status).toBe('todo');
            expect(step.hint).toContain('в этом шаге');
            expect(step.hint).toContain('«Проверить вебхук»');
        });

        it('нет, но бэкенд уже на приложении — оговорка про события и открытые линии', () => {
            const step = webhookStep(none, true);
            expect(step.status).toBe('warn');
            expect(step.summary).toContain('события CRM и открытые линии');
        });

        it('не похож на вебхук — оговорка с образцом адреса', () => {
            const step = webhookStep(
                { set: true, looksLikeWebhook: false },
                false,
            );
            expect(step.status).toBe('warn');
            expect(step.hint).toContain('rest/1/код');
        });

        it.each([false, true])('задан — сделано (на приложении: %s)', app => {
            expect(
                webhookStep({ set: true, looksLikeWebhook: true }, app).status,
            ).toBe('done');
        });
    });

    it('ключи: дата внесения по Москве', () => {
        expect(appKeysStep({ set: true, updatedAt: AT }).summary).toBe(
            'Ключи приложения внесены 15.12.2026 10:05.',
        );
        expect(appKeysStep({ set: true, updatedAt: null }).status).toBe('done');
        expect(appKeysStep({ set: false, updatedAt: null }).status).toBe(
            'todo',
        );
    });

    it('ключи внесены: проверка — в шаге установки, здесь такой кнопки нет', () => {
        const { hint } = appKeysStep({ set: true, updatedAt: AT });
        expect(hint).toContain('«Проверить подключение»');
        expect(hint).toContain('в шаге «Приложение April установлено»');
        expect(hint).not.toContain('в этом шаге');
    });

    describe('установка', () => {
        const none: InstallFacts = {
            active: false,
            installedAt: null,
            uninstalledAt: null,
            failure: null,
            lastRefresh: null,
        };
        const active: InstallFacts = {
            ...none,
            active: true,
            installedAt: AT,
        };
        const LATER = new Date(AT.getTime() + 60 * 60 * 1000);
        const install = (
            facts: InstallFacts,
            appKeys: ConnectionFlowFacts['appKeys'] = {
                set: true,
                updatedAt: AT,
            },
        ) => installStep(facts, appKeys);

        it('не ставили и удалено — сделать', () => {
            expect(install(none)).toMatchObject({
                status: 'todo',
                summary: 'Приложение April на портале не установлено.',
            });
            expect(install({ ...none, uninstalledAt: AT })).toMatchObject({
                status: 'todo',
                summary: 'Приложение April удалено с портала 15.12.2026 10:05.',
            });
        });

        it('стоит — сделано; видно, обновлялся ли токен', () => {
            expect(install(active)).toMatchObject({
                status: 'done',
                summary:
                    'Установлено 15.12.2026 10:05, токен ещё не обновлялся.',
            });
            expect(
                install({ ...active, lastRefresh: { at: AT, ok: true } }),
            ).toMatchObject({
                status: 'done',
                summary:
                    'Установлено 15.12.2026 10:05, токен обновлён 15.12.2026 10:05.',
            });
        });

        it('ключи не внесены — отметка об установке осталась от прежнего приложения', () => {
            const step = install(active, { set: false, updatedAt: null });
            expect(step.status).toBe('warn');
            expect(step.summary).toContain(
                'ключи приложения в админке не внесены',
            );
            expect(step.hint).toContain('«Ключи локального приложения»');
        });

        it('ключи внесены позже установки — ждём проверки, а не «сделано»', () => {
            const step = install(active, { set: true, updatedAt: LATER });
            expect(step).toMatchObject({
                status: 'warn',
                summary:
                    'Установлено 15.12.2026 10:05, а ключи внесены позже — 15.12.2026 11:05. Подходят ли они к приложению на портале, ещё не проверено.',
            });
            expect(step.hint).toContain('«Проверить подключение»');
        });

        it('новые ключи проверены или приложение поставили после них — сделано', () => {
            const newKeys = { set: true, updatedAt: LATER };
            expect(
                install(
                    { ...active, lastRefresh: { at: LATER, ok: true } },
                    newKeys,
                ).status,
            ).toBe('done');
            expect(
                install({ ...active, installedAt: LATER }, newKeys).status,
            ).toBe('done');
        });

        it('токен обновлялся ДО смены ключей — это ещё не проверка новых', () => {
            expect(
                install(
                    { ...active, lastRefresh: { at: AT, ok: true } },
                    { set: true, updatedAt: LATER },
                ).status,
            ).toBe('warn');
        });

        it('даты ключей нет — судим по установке, как раньше', () => {
            expect(install(active, { set: true, updatedAt: null }).status).toBe(
                'done',
            );
        });

        it('токен не обновился — оговорка', () => {
            expect(
                install({
                    ...active,
                    installedAt: null,
                    lastRefresh: { at: AT, ok: false },
                }),
            ).toMatchObject({
                status: 'warn',
                summary:
                    'Установлено, но последнее обновление токена 15.12.2026 10:05 не удалось.',
            });
        });

        it.each(MARKETPLACE_INSTALL_ERROR_STEPS)(
            'установка упала на «%s» — оговорка с этапом по-русски, без кода',
            code => {
                const step = install({
                    ...active,
                    failure: { step: code },
                    lastRefresh: { at: AT, ok: true },
                });
                expect(step.status).toBe('warn');
                expect(step.summary).toContain('этап — ');
                expect(`${step.summary} ${step.hint}`).not.toContain(code);
            },
        );

        it.each([null, 'unknown_step'])(
            'этап неизвестен (%s) — общая фраза без кода',
            code => {
                const step = install({
                    ...active,
                    failure: { step: code },
                });
                expect(step.status).toBe('warn');
                expect(step.summary).toBe(
                    'Установка приложения April остановилась с ошибкой.',
                );
            },
        );

        it('ошибка удалённой установки не важна — нужно ставить заново', () => {
            expect(
                install({
                    ...none,
                    uninstalledAt: AT,
                    failure: { step: 'events' },
                }).status,
            ).toBe('todo');
        });
    });

    describe('сотрудники', () => {
        it.each([
            [{ total: 0, unlinked: 0, besidesOwner: false }],
            [{ total: 1, unlinked: 1, besidesOwner: false }],
        ])('никого, кроме владельца, — сделать, но необязательно', facts => {
            const step = employeesStep(facts);
            expect(step.status).toBe('todo');
            expect(step.hint).toContain('необязательный');
            expect(step.hint).toContain('раздел портала «Сотрудники»');
        });

        it('есть несвязанные — оговорка со счётом', () => {
            const step = employeesStep({
                total: 4,
                unlinked: 1,
                besidesOwner: true,
            });
            expect(step.status).toBe('warn');
            expect(step.summary).toBe(
                'Участников кабинета: 4, без связи с пользователем Битрикс24: 1.',
            );
            expect(step.hint).toContain('необязательный');
            expect(step.hint).toContain('разделе портала «Сотрудники»');
        });

        it('все связаны — сделано со счётом', () => {
            const step = employeesStep({
                total: 4,
                unlinked: 0,
                besidesOwner: true,
            });
            expect(step.status).toBe('done');
            expect(step.summary).toContain('Участников кабинета: 4');
        });
    });

    describe('виджеты', () => {
        const facts = {
            selected: 1,
            expected: ['LEFT_MENU:report-sales', 'TASK_VIEW_TAB:report-sales'],
            installed: [] as string[],
        };

        it('не выбраны — сделать: отметить в шаге, тот же список в «Настройках приложений»', () => {
            const step = widgetsStep({ ...facts, selected: 0 }, true);
            expect(step.status).toBe('todo');
            expect(step.hint).toContain('«Сохранить и обновить виджеты»');
            expect(step.hint).toContain(
                '«Настройки приложений» → «Приложение April на портале»',
            );
        });

        it('приложения нет — пока нельзя', () => {
            const step = widgetsStep(facts, false);
            expect(step.status).toBe('blocked');
            expect(step.hint).toContain('«Приложение April установлено»');
        });

        it('ни одно место не стоит — сделать, часть — оговорка, все — сделано', () => {
            expect(widgetsStep(facts, true).status).toBe('todo');
            const partial = widgetsStep(
                { ...facts, installed: facts.expected.slice(0, 1) },
                true,
            );
            expect(partial.status).toBe('warn');
            expect(partial.summary).toBe(
                'Виджетов выбрано: 1, мест встройки стоит: 1 из 2.',
            );
            const done = widgetsStep(
                { ...facts, installed: facts.expected },
                true,
            );
            expect(done.status).toBe('done');
            expect(done.hint).toContain('«Подключение» → «Виджеты приложения»');
        });
    });

    describe('поля и смарт-процессы', () => {
        const component = (status: string | null, reasonCode: string | null) =>
            entitiesStep({ kind: 'component', status, reasonCode });

        it('портал заведён вручную: решает отметка', () => {
            const marked = entitiesStep({ kind: 'legacy', marked: true });
            expect(marked.status).toBe('done');
            expect(marked.summary).toContain('отмечено вручную');

            const unmarked = entitiesStep({ kind: 'legacy', marked: false });
            expect(unmarked.status).toBe('todo');
            expect(unmarked.hint).toContain('«Поля и сущности»');
            expect(unmarked.hint).toContain('в этом шаге');
        });

        it('приложения нет или портал отключён — пока нельзя', () => {
            expect(entitiesStep({ kind: 'not_installed' }).status).toBe(
                'blocked',
            );
            const blocked = entitiesStep({ kind: 'blocked' });
            expect(blocked.status).toBe('blocked');
            expect(blocked.hint).toContain('«Подключение» → «Заявки»');
        });

        it('ждёт одобрения — пока нельзя', () => {
            expect(component(null, null).status).toBe('blocked');
            const waiting = component(
                'pending',
                COMPONENT_REASON_AWAITING_APPROVAL,
            );
            expect(waiting.status).toBe('blocked');
            expect(waiting.hint).toContain('«Подключение» → «Заявки»');
        });

        it('идёт установка — ждать; стоит — сделано; упала — оговорка', () => {
            expect(component('pending', null).status).toBe('todo');
            expect(component('installing', null).status).toBe('todo');
            expect(component('installed', null).status).toBe('done');
            expect(component('error', 'step_failed').status).toBe('warn');
        });
    });

    it('режим авторизации: вебхук — сделать; авто — по установке; OAuth без установки — оговорка', () => {
        expect(
            authModeStep({ mode: 'webhook', stored: true }, true).status,
        ).toBe('todo');
        expect(authModeStep({ mode: 'auto', stored: false }, true).status).toBe(
            'done',
        );
        expect(
            authModeStep({ mode: 'auto', stored: false }, false).status,
        ).toBe('todo');
        expect(authModeStep({ mode: 'app', stored: true }, true).status).toBe(
            'done',
        );
        expect(authModeStep({ mode: 'app', stored: true }, false).status).toBe(
            'warn',
        );
    });
});
