import 'reflect-metadata';
import {
    HTTP_CODE_METADATA,
    MODULE_METADATA,
    PATH_METADATA,
} from '@nestjs/common/constants';
import { Role } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import type { CabinetAccessService } from '../../../access/cabinet-access.service';
import {
    CabinetAdminModule,
    CabinetApiModule,
    CabinetTelegramWebhookModule,
} from '../../../cabinet-api.module';
import type { CabinetPeopleAddService } from '../cabinet-people-add.service';
import type { CabinetPeopleLinksService } from '../cabinet-people-links.service';
import type { CabinetPeopleListsService } from '../cabinet-people-lists.service';
import type { CabinetPeopleReadService } from '../cabinet-people-read.service';
import type { CabinetPeopleUpdateService } from '../cabinet-people-update.service';
import { CabinetPeopleAdminController } from '../cabinet-people.admin.controller';
import { PLATFORM, PORTAL } from './people.fixture';

const ADMIN = { sub: 'admin', login: 'admin', role: Role.SUPER_USER };
const EXPIRES = new Date('2027-01-01T09:00:00Z');
const LINK = {
    url: 'https://site.test/x',
    expiresAt: EXPIRES,
    emailSent: false,
};
const LINK_DTO = { ...LINK, expiresAt: EXPIRES.toISOString() };

const HANDLERS = [
    'table',
    'add',
    'changeLists',
    'telegramLink',
    'change',
    'confirmLink',
] as const satisfies readonly (keyof CabinetPeopleAdminController)[];

const metadataOf = (key: string, target: object): unknown =>
    Reflect.getMetadata(key, target) as unknown;

const handlerOf = (name: (typeof HANDLERS)[number]): object =>
    Object.getOwnPropertyDescriptor(
        CabinetPeopleAdminController.prototype,
        name,
    )?.value as object;

describe('CabinetPeopleAdminController', () => {
    const resolve = jest.fn().mockResolvedValue(PLATFORM);
    const read = jest.fn().mockResolvedValue({ people: [] });
    const add = jest.fn();
    const updateLists = jest.fn().mockResolvedValue(['part_op']);
    const telegramLink = jest.fn();
    const emailConfirmLink = jest.fn().mockResolvedValue(LINK);
    const controller = new CabinetPeopleAdminController(
        { resolve } as unknown as CabinetAccessService,
        { read } as unknown as CabinetPeopleReadService,
        { add } as unknown as CabinetPeopleAddService,
        {} as unknown as CabinetPeopleUpdateService,
        { update: updateLists } as unknown as CabinetPeopleListsService,
        {
            telegramLink,
            emailConfirmLink,
        } as unknown as CabinetPeopleLinksService,
    );

    it('только для SUPER_USER, адрес — под порталом', () => {
        expect(metadataOf(ROLES_KEY, CabinetPeopleAdminController)).toEqual([
            Role.SUPER_USER,
        ]);
        expect(metadataOf(PATH_METADATA, CabinetPeopleAdminController)).toBe(
            'admin/cabinet/portals/:portalId/people',
        );
        // Ни одна ручка не переопределяет роль класса.
        for (const name of HANDLERS) {
            expect(metadataOf(ROLES_KEY, handlerOf(name))).toBeUndefined();
        }
    });

    it('подключён только к админке', () => {
        const controllersOf = (module: object) =>
            metadataOf(MODULE_METADATA.CONTROLLERS, module);
        expect(controllersOf(CabinetAdminModule)).toContain(
            CabinetPeopleAdminController,
        );
        for (const module of [CabinetApiModule, CabinetTelegramWebhookModule]) {
            expect(controllersOf(module)).not.toContain(
                CabinetPeopleAdminController,
            );
        }
    });

    it('ручки POST отвечают 200', () => {
        for (const name of ['add', 'telegramLink', 'confirmLink'] as const) {
            expect(metadataOf(HTTP_CODE_METADATA, handlerOf(name))).toBe(200);
        }
    });

    it('refresh: 1 и true — мимо кэша, остальное — из кэша', async () => {
        for (const [value, refresh] of [
            ['1', true],
            ['true', true],
            ['0', false],
            [undefined, false],
        ] as const) {
            await controller.table(ADMIN, 12, value);
            expect(read).toHaveBeenLastCalledWith(PORTAL, refresh);
        }
        expect(resolve).toHaveBeenLastCalledWith(ADMIN, 12n);
    });

    it('пачка: ссылка со сроком строкой, без ссылки — null', async () => {
        const base = {
            email: 'a@company.ru',
            bitrixUserId: '7',
            ok: true,
            error: null,
            person: null,
        };
        add.mockResolvedValue([
            { ...base, link: LINK },
            { ...base, link: null },
        ]);
        await expect(
            controller.add(ADMIN, 12, { people: [], letter: 'confirm' }),
        ).resolves.toEqual({
            results: [
                { ...base, link: LINK_DTO },
                { ...base, link: null },
            ],
        });
        expect(add).toHaveBeenCalledWith(PLATFORM, [], 'confirm');
    });

    it('списки: чьи и какие остались', async () => {
        await expect(
            controller.changeLists(ADMIN, 12, {
                bitrixUserId: '7',
                lists: { part_op: true },
            }),
        ).resolves.toEqual({ bitrixUserId: '7', lists: ['part_op'] });
        expect(updateLists).toHaveBeenCalledWith(12, '7', { part_op: true });
    });

    it('ссылки подтверждения почты и для Telegram — по договору', async () => {
        await expect(controller.confirmLink(ADMIN, 12, 'm-1')).resolves.toEqual(
            LINK_DTO,
        );

        telegramLink.mockResolvedValue({
            code: 'CODE',
            deepLink: 'https://t.me/bot?start=CODE',
            botUsername: 'bot',
            expiresAt: EXPIRES.toISOString(),
        });
        await expect(
            controller.telegramLink(ADMIN, 12, { bitrixUserId: '7' }),
        ).resolves.toEqual({
            url: 'https://t.me/bot?start=CODE',
            code: 'CODE',
            botUsername: 'bot',
            expiresAt: EXPIRES.toISOString(),
        });
    });
});
