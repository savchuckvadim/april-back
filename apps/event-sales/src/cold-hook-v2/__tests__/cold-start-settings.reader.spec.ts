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

    it('читает настройки прозвона: стадии адресами, исключения набором', async () => {
        const r = reader({
            xoStartPozvonStage: 'C97:UC_YJOC8K',
            xoStartPozvonRestartStage: 'C97:UC_8144OL',
            xoStartPozvonSkipStages: 'C97:UC_EEKDAI, C97:LOSE',
        });

        const options = await r.pozvonOptions('d');

        expect(options.stage).toEqual({
            categoryId: '97',
            stageId: 'C97:UC_YJOC8K',
        });
        expect(options.restartStage).toEqual({
            categoryId: '97',
            stageId: 'C97:UC_8144OL',
        });
        expect([...options.skipStages].sort()).toEqual([
            'C97:LOSE',
            'C97:UC_EEKDAI',
        ]);
    });

    it('стадия запуска не задана — прозвон выключен', async () => {
        const r = reader({
            xoStartPozvonStage: '',
            xoStartPozvonRestartStage: 'C97:UC_8144OL',
        });
        expect((await r.pozvonOptions('d')).stage).toBeNull();
    });

    it('настройки прозвона не прочитались — режим выключен, а не «куда-нибудь»', async () => {
        const r = reader(new Error('redis down'));

        const options = await r.pozvonOptions('d');

        expect(options.stage).toBeNull();
        expect(options.restartStage).toBeNull();
        expect(options.skipStages.size).toBe(0);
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
