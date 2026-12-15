import {
    authModeStep,
    entitiesStep,
    widgetsStep,
} from '../connection-flow-app.steps';
import { moscowDateTime } from '../connection-flow.format';
import {
    appKeysStep,
    installStep,
    organizationStep,
    webhookStep,
} from '../connection-flow-portal.steps';

const AT = new Date('2026-12-15T07:05:00Z');

describe('шаги мастера подключения портала', () => {
    it('время — по Москве, без ICU', () => {
        expect(moscowDateTime(AT)).toBe('15.12.2026 10:05');
        expect(moscowDateTime(new Date('2026-12-31T22:00:00Z'))).toBe(
            '01.01.2027 01:00',
        );
    });

    it('вебхук: нет — сделать; не похож на вебхук — оговорка; есть — сделано', () => {
        expect(
            webhookStep({ set: false, looksLikeWebhook: false }).status,
        ).toBe('todo');
        const odd = webhookStep({ set: true, looksLikeWebhook: false });
        expect(odd.status).toBe('warn');
        expect(odd.hint).toContain('rest/1/код');
        expect(webhookStep({ set: true, looksLikeWebhook: true }).status).toBe(
            'done',
        );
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

    it('установка: удалено, не установлено, токен ещё не обновлялся', () => {
        const base = {
            active: false,
            installedAt: null,
            uninstalledAt: null,
            lastRefresh: null,
        };
        expect(installStep({ ...base, uninstalledAt: AT }).summary).toBe(
            'Приложение April удалено с портала 15.12.2026 10:05.',
        );
        expect(installStep(base).summary).toBe(
            'Приложение April на портале не установлено.',
        );
        const fresh = installStep({ ...base, active: true, installedAt: AT });
        expect(fresh.status).toBe('done');
        expect(fresh.summary).toBe(
            'Установлено 15.12.2026 10:05, токен ещё не обновлялся.',
        );
        const failed = installStep({
            ...base,
            active: true,
            lastRefresh: { at: AT, ok: false },
        });
        expect(failed.status).toBe('warn');
        expect(failed.summary).toBe(
            'Установлено, но последнее обновление токена 15.12.2026 10:05 не удалось.',
        );
    });

    it('организация без владельца — оговорка', () => {
        const step = organizationStep({ name: 'ООО Ромашка', ownerName: null });
        expect(step.status).toBe('warn');
        expect(step.summary).toBe(
            'Организация «ООО Ромашка», владелец кабинета не назначен.',
        );
    });

    it('виджеты: ни одна пара не стоит — сделать; все стоят — сделано', () => {
        const facts = {
            selected: 1,
            expected: ['LEFT_MENU:report-sales'],
            installed: [] as string[],
        };
        expect(widgetsStep(facts, true).status).toBe('todo');
        expect(
            widgetsStep({ ...facts, installed: facts.expected }, true).status,
        ).toBe('done');
        expect(widgetsStep(facts, false).status).toBe('blocked');
    });

    it('сущности: идёт установка, ошибка, портал отключён', () => {
        expect(
            entitiesStep({
                kind: 'component',
                status: 'installing',
                reasonCode: null,
            }).status,
        ).toBe('todo');
        expect(
            entitiesStep({
                kind: 'component',
                status: 'error',
                reasonCode: 'step_failed',
            }).status,
        ).toBe('warn');
        expect(
            entitiesStep({ kind: 'component', status: null, reasonCode: null })
                .status,
        ).toBe('blocked');
        expect(entitiesStep({ kind: 'blocked' }).summary).toBe(
            'Портал отключён от сервиса April.',
        );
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
