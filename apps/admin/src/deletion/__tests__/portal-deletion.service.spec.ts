import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { LocalAppConnectionService } from '@lib/marketplace-core';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { PortalOnlineCacheService } from '@lib/portal-lib/store/portal-online-cache.service';
import { DeletionItem } from '../deletion.types';
import {
    PLACEHOLDER_PORTAL_TABLE_RULES,
    PORTAL_TABLE_RULES,
} from '../lib/linked-tables.registry';
import {
    DeletionTargetRepository,
    PortalToDelete,
} from '../repositories/deletion-target.repository';
import { LinkedRowsService } from '../services/linked-rows.service';
import { PortalDeletionService } from '../services/portal-deletion.service';

const DOMAIN = 'garant.bitrix24.ru';

const portalRow = (
    overrides: Partial<PortalToDelete> = {},
): PortalToDelete => ({
    id: 7n,
    domain: DOMAIN,
    member_id: null,
    C_REST_CLIENT_ID: null,
    C_REST_CLIENT_SECRET: null,
    C_REST_WEB_HOOK_URL: null,
    ...overrides,
});

const item = (title: string, count = 1): DeletionItem => ({
    title,
    count,
    more: false,
    hint: null,
});

interface Setup {
    portal?: PortalToDelete | null;
    blockers?: DeletionItem[];
    removable?: DeletionItem[];
    keys?: Record<string, string | null>;
    appKeys?: boolean;
}

function setup({
    portal = portalRow(),
    blockers = [],
    removable = [],
    keys = { nestKey: null, vibeKey: null },
    appKeys = false,
}: Setup = {}) {
    const targets = {
        findPortal: jest.fn().mockResolvedValue(portal),
        deletePortal: jest.fn().mockResolvedValue(undefined),
        deletePlaceholderPortal: jest.fn().mockResolvedValue(undefined),
    };
    const linked = {
        ofPortal: jest.fn().mockResolvedValue({ blockers, removable }),
    };
    const cache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const service = new PortalDeletionService(
        targets as unknown as DeletionTargetRepository,
        linked as unknown as LinkedRowsService,
        {
            getAll: jest.fn().mockResolvedValue(keys),
        } as unknown as PortalKeysService,
        {
            summaries: jest.fn().mockResolvedValue([
                {
                    keys: { set: appKeys, updatedAt: null },
                    lastRefresh: null,
                },
            ]),
        } as unknown as LocalAppConnectionService,
        cache as unknown as PortalOnlineCacheService,
    );
    return { service, targets, linked, cache };
}

describe('PortalDeletionService.check', () => {
    it('пустой портал удалить можно', async () => {
        const removable = [item('Загруженные данные отчёта KPI', 12)];
        const { service, targets } = setup({ removable });

        await expect(service.check(7)).resolves.toEqual({
            id: 7,
            title: DOMAIN,
            canDelete: true,
            blockers: [],
            removable,
        });
        expect(targets.deletePortal).not.toHaveBeenCalled();
    });

    it.each<[string, Setup, string]>([
        ['ключ портала', { keys: { nestKey: 'ключ' } }, 'Ключи портала'],
        [
            'ключи локального приложения',
            { appKeys: true },
            'Ключи локального приложения',
        ],
        [
            'вебхук старого сайта',
            { portal: portalRow({ C_REST_WEB_HOOK_URL: 'адрес' }) },
            'Ключи старого сайта',
        ],
        [
            'люди в кабинете',
            { blockers: [item('Сотрудники в кабинете')] },
            'Сотрудники в кабинете',
        ],
    ])('%s — удалять нельзя', async (_name, options, title) => {
        const { service } = setup(options);

        const check = await service.check(7);

        expect(check.canDelete).toBe(false);
        expect(check.blockers.map(blocker => blocker.title)).toEqual([title]);
    });

    it('значения ключей в ответ не попадают', async () => {
        const { service } = setup({ keys: { nestKey: 'секретное-значение' } });

        expect(JSON.stringify(await service.check(7))).not.toContain(
            'секретное-значение',
        );
    });

    it('портала нет — 404', async () => {
        const { service } = setup({ portal: null });
        await expect(service.check(404)).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });
});

describe('PortalDeletionService: строка-заготовка', () => {
    const OLD_KEYS = {
        C_REST_CLIENT_ID: 'id',
        C_REST_CLIENT_SECRET: 'secret',
        C_REST_WEB_HOOK_URL: 'hook',
    };
    const etalon = portalRow({ id: 6n, domain: 'etalon', ...OLD_KEYS });

    it('поставщик и ключи старого сайта исчезнут вместе с ней', async () => {
        const { service, targets, linked } = setup({
            portal: etalon,
            removable: [item('Поставщики')],
        });

        const check = await service.check(6);

        expect(check.canDelete).toBe(true);
        expect(check.removable).toMatchObject([
            { title: 'Поставщики', count: 1 },
            { title: 'Ключи старого сайта', count: 3 },
        ]);
        expect(linked.ofPortal).toHaveBeenCalledWith(
            6,
            'etalon',
            PLACEHOLDER_PORTAL_TABLE_RULES,
        );

        await service.delete(6, 'etalon', 'admin');

        expect(targets.deletePlaceholderPortal).toHaveBeenCalledWith(6n);
        expect(targets.deletePortal).not.toHaveBeenCalled();
    });

    it.each<[string, Setup]>([
        ['вебхук в новых ключах', { keys: { nestKey: 'ключ' } }],
        ['ключи приложения', { appKeys: true }],
        ['документы', { blockers: [item('Счета')] }],
    ])('%s — удалять нельзя и её', async (_name, options) => {
        const { service, targets } = setup({ portal: etalon, ...options });

        await expect(
            service.delete(6, 'etalon', 'admin'),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(targets.deletePlaceholderPortal).not.toHaveBeenCalled();
    });

    it('настоящий портал со старыми ключами — прежние строгие правила', async () => {
        const { service, linked } = setup({ portal: portalRow(OLD_KEYS) });

        const check = await service.check(7);

        expect(check.canDelete).toBe(false);
        expect(linked.ofPortal).toHaveBeenCalledWith(
            7,
            DOMAIN,
            PORTAL_TABLE_RULES,
        );
    });
});

describe('PortalDeletionService.delete', () => {
    it('пустой портал удаляется, его кэш сбрасывается', async () => {
        const removable = [item('Настройки приложений')];
        const { service, targets, cache } = setup({ removable });

        await expect(
            service.delete(7, ` ${DOMAIN} `, 'admin'),
        ).resolves.toEqual({ id: 7, title: DOMAIN, removed: removable });
        expect(targets.deletePortal).toHaveBeenCalledWith(7n);
        expect(cache.invalidate).toHaveBeenCalledWith(DOMAIN);
    });

    it.each(['april-garant.bitrix24.ru', 'garant', 'garant.bitrix24.r', ''])(
        'введено «%s» — отказ до проверки базы',
        async domain => {
            const { service, targets, linked } = setup();

            await expect(
                service.delete(7, domain, 'admin'),
            ).rejects.toBeInstanceOf(UserInputException);
            expect(linked.ofPortal).not.toHaveBeenCalled();
            expect(targets.deletePortal).not.toHaveBeenCalled();
        },
    );

    it('с проверки до удаления что-то появилось — отказ с перечнем', async () => {
        const { service, targets } = setup({
            blockers: [item('Счета', 3)],
            keys: { nestKey: 'ключ' },
        });

        const refusal = service.delete(7, DOMAIN, 'admin');

        await expect(refusal).rejects.toBeInstanceOf(ConflictException);
        await expect(refusal).rejects.toThrow('Ключи портала — 1, Счета — 3');
        expect(targets.deletePortal).not.toHaveBeenCalled();
    });

    it('у портала нет домена — подтверждают номером', async () => {
        const { service, targets, cache } = setup({
            portal: portalRow({ domain: null }),
        });

        await service.delete(7, 'Портал № 7', null);

        expect(targets.deletePortal).toHaveBeenCalledWith(7n);
        expect(cache.invalidate).not.toHaveBeenCalled();
    });
});
