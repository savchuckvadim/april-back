import { Logger } from '@nestjs/common';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { PozvonSettingsReader } from '../services/pozvon-settings.reader';

/** Настройки прозвона: стадии адресами, бот, порталы подстраховки. */
const reader = (
    settings: Record<string, unknown> | Error,
    rows: unknown[] = [],
) =>
    new PozvonSettingsReader({
        resolve: jest.fn(() =>
            settings instanceof Error
                ? Promise.reject(settings)
                : Promise.resolve(settings),
        ),
        listByAppCode: jest.fn(() => Promise.resolve(rows)),
    } as unknown as PortalAppSettingsService);

describe('PozvonSettingsReader', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('стадии читаются адресами, исключения — набором', async () => {
        const options = await reader({
            xoStartPozvonStage: 'C97:UC_YJOC8K',
            xoStartPozvonRestartStage: 'C97:UC_8144OL',
            xoStartPozvonSkipStages: 'C97:UC_EEKDAI, C97:LOSE',
        }).options('d');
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
        expect(
            (await reader({ xoStartPozvonStage: '' }).options('d')).stage,
        ).toBeNull();
    });

    it('настройки не прочитались — выключен, а не «куда-нибудь»', async () => {
        const options = await reader(new Error('redis down')).options('d');
        expect(options.stage).toBeNull();
        expect(options.restartStage).toBeNull();
        expect(options.skipStages.size).toBe(0);
    });

    it('бот — первый из «Сотрудников-ботов обзвона»; пусто или сбой — 0', async () => {
        expect(
            await reader({ xoStartBotUserIds: '643, 644' }).botUserId('d'),
        ).toBe(643);
        expect(await reader({ xoStartBotUserIds: '' }).botUserId('d')).toBe(0);
        expect(await reader(new Error('x')).botUserId('d')).toBe(0);
    });

    it('подстраховка — только порталы, где флаг сохранён как true', async () => {
        const domains = await reader({}, [
            {
                domain: 'gsr.bitrix24.ru',
                settings: { xo_start_pozvon_rescue_enabled: true },
            },
            {
                domain: 'garant.bitrix24.ru',
                settings: { xo_start_pozvon_rescue_enabled: false },
            },
            { domain: 'alfa.bitrix24.ru', settings: {} },
        ]).rescueDomains();
        expect(domains).toEqual(['gsr.bitrix24.ru']);
    });
});
