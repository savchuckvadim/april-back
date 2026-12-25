import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    type PortalAppSettingDescriptor,
    type PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { CabinetPeopleListsService } from '../cabinet-people-lists.service';
import { PEOPLE_LIST_CODES, PEOPLE_LISTS } from '../people-lists.registry';

const PORTAL_ID = 12;

/** Настройки портала в памяти: чтение сырых строк и запись патчем. */
function settingsStore(
    initial: Partial<Record<EnumPortalAppCode, Record<string, unknown>>>,
) {
    const stored = new Map(
        Object.entries(initial).map(([app, settings]) => [
            app,
            { ...settings },
        ]),
    );
    const save = jest.fn(
        (_portalId: number, app: string, patch: Record<string, unknown>) => {
            stored.set(app, { ...stored.get(app), ...patch });
            return Promise.resolve({});
        },
    );
    const service = {
        listByPortal: jest.fn(() =>
            Promise.resolve(
                [...stored].map(([appCode, settings]) => ({
                    appCode,
                    settings,
                })),
            ),
        ),
        save,
    } as unknown as PortalAppSettingsService;
    return { stored, save, lists: new CabinetPeopleListsService(service) };
}

describe('PEOPLE_LISTS: реестр списков', () => {
    it('каждый код описан один раз, по-русски и без кодов настроек', () => {
        expect(PEOPLE_LISTS.map(list => list.code)).toEqual([
            ...PEOPLE_LIST_CODES,
        ]);
        for (const list of PEOPLE_LISTS) {
            expect(`${list.title} ${list.description}`).not.toMatch(
                /[a-z]+_[a-z_]+/,
            );
            expect(list.description).toMatch(/[а-я]/);
        }
    });

    it('за каждым списком — настройка портала с выбором сотрудников', () => {
        for (const list of PEOPLE_LISTS) {
            const schema = PORTAL_APP_SETTINGS_SCHEMA[list.app] as Record<
                string,
                PortalAppSettingDescriptor
            >;
            const descriptor = Object.values(schema).find(
                item => item.code === list.settingCode,
            );
            expect(descriptor?.pick).toBe('bitrix-users');
            expect(descriptor?.type).toBe('string');
        }
    });

    it('к возможности портала относятся только рассылки, не отделы', () => {
        const parts = PEOPLE_LISTS.filter(list => list.kind === 'part');
        expect(parts.filter(list => list.feature)).toEqual([]);
    });
});

describe('CabinetPeopleListsService', () => {
    it('читает сохранённое: пусто, мусор и повторы — не люди', async () => {
        const { lists } = settingsStore({
            [EnumPortalAppCode.portal]: {
                people_part_op_user_ids: '7, 42; 7 abc',
            },
            [EnumPortalAppCode.eventSales]: { deal_audit_digest_user_ids: '' },
        });
        const members = await lists.read(PORTAL_ID);
        expect(members.get('part_op')).toEqual(['7', '42']);
        expect(members.get('deal_audit')).toEqual([]);
        expect(members.get('owner_report')).toEqual([]);
    });

    it('добавляет ровно один ID в конец, чужие и порядок не трогает', async () => {
        const { lists, stored, save } = settingsStore({
            [EnumPortalAppCode.kpiSales]: {
                ai_analytics_rop_user_ids: '42, 1',
                ai_analytics_digest_all_user_ids: '5',
            },
        });
        await expect(
            lists.update(PORTAL_ID, '7', { calls_rop: true, part_os: true }),
        ).resolves.toEqual(['part_os', 'calls_rop']);
        expect(stored.get(EnumPortalAppCode.kpiSales)).toEqual({
            ai_analytics_rop_user_ids: '42, 1, 7',
            ai_analytics_digest_all_user_ids: '5',
        });
        expect(save).toHaveBeenCalledWith(PORTAL_ID, EnumPortalAppCode.portal, {
            people_part_os_user_ids: '7',
        });
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('убирает ровно один ID; последний человек — пустая настройка', async () => {
        const { lists, stored } = settingsStore({
            [EnumPortalAppCode.eventSales]: {
                deal_audit_digest_user_ids: '1, 7, 42',
                period_digest_user_ids: '7',
            },
        });
        await expect(
            lists.update(PORTAL_ID, '7', {
                deal_audit: false,
                period_digest: false,
            }),
        ).resolves.toEqual([]);
        expect(stored.get(EnumPortalAppCode.eventSales)).toEqual({
            deal_audit_digest_user_ids: '1, 42',
            period_digest_user_ids: '',
        });
    });

    it('ID — целиком: «7» не задевает «77»', async () => {
        const { lists, stored } = settingsStore({
            [EnumPortalAppCode.portal]: { people_part_op_user_ids: '77, 7' },
        });
        await lists.update(PORTAL_ID, '7', { part_op: false });
        expect(stored.get(EnumPortalAppCode.portal)).toEqual({
            people_part_op_user_ids: '77',
        });
    });

    it('менять нечего — ничего не пишет', async () => {
        const { lists, save } = settingsStore({
            [EnumPortalAppCode.portal]: { people_part_op_user_ids: '7' },
        });
        await expect(
            lists.update(PORTAL_ID, '7', { part_op: true, part_tmc: false }),
        ).resolves.toEqual(['part_op']);
        expect(save).not.toHaveBeenCalled();
    });

    it('неизвестный код — отказ до первой записи', async () => {
        const { lists, save } = settingsStore({});
        await expect(
            lists.update(PORTAL_ID, '7', { part_op: true, unknown: true }),
        ).rejects.toThrow('Списка «unknown» нет');
        expect(save).not.toHaveBeenCalled();
    });

    it('пустой запрос и не «да/нет» — отказ по-русски', async () => {
        const { lists } = settingsStore({});
        await expect(lists.update(PORTAL_ID, '7', {})).rejects.toBeInstanceOf(
            UserInputException,
        );
        await expect(
            lists.update(PORTAL_ID, '7', {
                part_op: 'yes',
            } as unknown as Record<string, boolean>),
        ).rejects.toThrow('«ОП»');
    });
});
