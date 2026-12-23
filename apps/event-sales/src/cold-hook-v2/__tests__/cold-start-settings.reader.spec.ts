import { Logger } from '@nestjs/common';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { ColdStartSettingsReader } from '../services/silence/cold-start-settings.reader';

/** Настройки запуска ХО: значения из портала, дефолты на сбой чтения. */
const reader = (settings: Record<string, unknown> | Error) =>
    new ColdStartSettingsReader({
        resolve: jest.fn(() =>
            settings instanceof Error
                ? Promise.reject(settings)
                : Promise.resolve(settings),
        ),
    } as unknown as PortalAppSettingsService);

describe('ColdStartSettingsReader', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('читает значения портала', async () => {
        const r = reader({
            xoStartBaseDealTitle: 'client',
            baseDealTitleAssign: true,
            xoStartCompanyFollowsResponsible: false,
            withOpHistoryLegacy: true,
            xoStartBusyDuplicateTask: 'skip_any',
            xoStartBusyResetBaseStage: true,
        });
        expect(await r.baseDealTitleMode('d')).toBe('client');
        expect(await r.companyFollowsResponsible('d')).toBe(false);
        expect(await r.opHistoryLegacy('d')).toBe(true);
        expect(await r.busyClientOptions('d')).toEqual({
            duplicateTask: 'skip_any',
            resetBaseStage: true,
        });
    });

    it('названия выключены целиком — Битрикс, что бы ни стояло в настройке запуска', async () => {
        const r = reader({
            xoStartBaseDealTitle: 'client',
            baseDealTitleAssign: false,
        });
        expect(await r.baseDealTitleMode('d')).toBe('default');
    });

    it('мусор в настройке второй задачи — дефолт skip_xo', async () => {
        const r = reader({ xoStartBusyDuplicateTask: 'whatever' });
        expect((await r.busyClientOptions('d')).duplicateTask).toBe('skip_xo');
    });

    it('настройки не прочитались — дефолты: Битрикс, компания переходит, новый формат истории, skip_xo и без возврата в «Холодные»', async () => {
        const r = reader(new Error('redis down'));
        expect(await r.baseDealTitleMode('d')).toBe('default');
        expect(await r.companyFollowsResponsible('d')).toBe(true);
        expect(await r.opHistoryLegacy('d')).toBe(false);
        expect(await r.busyClientOptions('d')).toEqual({
            duplicateTask: 'skip_xo',
            resetBaseStage: false,
        });
    });
});
