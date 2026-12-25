import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    PortalRegistrationService,
    RegisteredPortal,
} from '@lib/portal-lib/store/registration';
import { CabinetPortalRepository } from '../../../persistence/cabinet-portal.repository';
import {
    CabinetConnectionStartService,
    StartConnectionInput,
} from '../cabinet-connection-start.service';

interface ClientRow {
    id: bigint;
    name: string;
    email: string | null;
}

const DOMAIN = 'company.bitrix24.ru';

const inputOf = (
    patch: Partial<StartConnectionInput> = {},
): StartConnectionInput => ({
    domain: DOMAIN,
    clientId: null,
    clientName: 'ООО Ромашка',
    clientEmail: null,
    ...patch,
});

/** «База» в памяти: повторный вызов видит то, что записал первый. */
function setup(
    clients: ClientRow[] = [],
    portals: { id: bigint; domain: string; clientId: bigint | null }[] = [],
) {
    let nextId = 100n;
    const repository = {
        findClient: jest.fn((id: bigint) =>
            Promise.resolve(clients.find(row => row.id === id) ?? null),
        ),
        findClientByEmail: jest.fn((email: string) =>
            Promise.resolve(clients.find(row => row.email === email) ?? null),
        ),
        createClient: jest.fn((row: Omit<ClientRow, 'id'>) => {
            const client = { id: nextId++, ...row };
            clients.push(client);
            return Promise.resolve(client);
        }),
        attachClient: jest.fn((portalId: bigint, clientId: bigint) => {
            const portal = portals.find(row => row.id === portalId);
            if (portal) portal.clientId = clientId;
            return Promise.resolve(portal);
        }),
    };
    const registration = {
        findByDomain: jest.fn(
            (domain: string): Promise<RegisteredPortal | null> => {
                const portal = portals.find(row => row.domain === domain);
                if (!portal) return Promise.resolve(null);
                const owner = clients.find(row => row.id === portal.clientId);
                return Promise.resolve({
                    id: portal.id,
                    domain: portal.domain,
                    clients: owner ? { id: owner.id, name: owner.name } : null,
                });
            },
        ),
        create: jest.fn((row: { domain: string; clientId: bigint | null }) => {
            const portal = { id: nextId++, ...row };
            portals.push(portal);
            return Promise.resolve(portal);
        }),
    };
    const service = new CabinetConnectionStartService(
        repository as unknown as CabinetPortalRepository,
        registration as unknown as PortalRegistrationService,
    );
    const expectNothingWritten = () => {
        expect(repository.createClient).not.toHaveBeenCalled();
        expect(repository.attachClient).not.toHaveBeenCalled();
        expect(registration.create).not.toHaveBeenCalled();
    };
    return { service, repository, registration, expectNothingWritten };
}

const ROMASHKA: ClientRow = { id: 5n, name: 'ООО Ромашка', email: 'r@r.ru' };
const ALFA: ClientRow = { id: 6n, name: 'Альфа-Центр', email: null };

describe('CabinetConnectionStartService (начать подключение)', () => {
    it('новые организация и портал; домен и email приведены к одному виду', async () => {
        const { service, repository, registration } = setup();

        const started = await service.start(
            inputOf({
                domain: ' https://Company.bitrix24.ru/crm/deal/ ',
                clientName: ' ООО Ромашка ',
                clientEmail: ' R@R.ru ',
            }),
        );

        expect(started).toEqual({
            portalId: 101,
            domain: DOMAIN,
            clientId: 100,
            clientName: 'ООО Ромашка',
            createdClient: true,
            createdPortal: true,
        });
        expect(repository.createClient).toHaveBeenCalledWith({
            name: 'ООО Ромашка',
            email: 'r@r.ru',
        });
        expect(registration.create).toHaveBeenCalledWith({
            domain: DOMAIN,
            clientId: 100n,
        });
    });

    it('организация выбрана в списке — новая не создаётся', async () => {
        const { service, repository } = setup([{ ...ALFA }]);

        const started = await service.start(
            inputOf({ clientId: 6, clientName: null }),
        );

        expect(started).toMatchObject({
            clientId: 6,
            clientName: 'Альфа-Центр',
            createdClient: false,
            createdPortal: true,
        });
        expect(repository.createClient).not.toHaveBeenCalled();
    });

    it('организация с таким email уже есть — берётся она', async () => {
        const { service } = setup([{ ...ROMASHKA }]);

        expect(
            await service.start(
                inputOf({ clientName: 'Другое имя', clientEmail: 'R@r.ru' }),
            ),
        ).toMatchObject({
            clientId: 5,
            clientName: 'ООО Ромашка',
            createdClient: false,
            createdPortal: true,
        });
    });

    it('портал уже есть без организации — привязывается', async () => {
        const { service, repository, registration } = setup(
            [{ ...ALFA }],
            [{ id: 12n, domain: DOMAIN, clientId: null }],
        );

        expect(await service.start(inputOf({ clientId: 6 }))).toEqual({
            portalId: 12,
            domain: DOMAIN,
            clientId: 6,
            clientName: 'Альфа-Центр',
            createdClient: false,
            createdPortal: false,
        });
        expect(repository.attachClient).toHaveBeenCalledWith(12n, 6n);
        expect(registration.create).not.toHaveBeenCalled();
    });

    it('портал уже у этой организации — ответ без изменений', async () => {
        const { service, expectNothingWritten } = setup(
            [{ ...ALFA }],
            [{ id: 12n, domain: DOMAIN, clientId: 6n }],
        );

        expect(await service.start(inputOf({ clientId: 6 }))).toMatchObject({
            portalId: 12,
            clientId: 6,
            createdClient: false,
            createdPortal: false,
        });
        expectNothingWritten();
    });

    it.each([
        ['с email', 'r@r.ru'],
        ['без email', null],
    ])(
        'повторный вызов с теми же данными (%s) ничего не дублирует',
        async (_name, clientEmail) => {
            const { service, repository, registration } = setup();
            const first = await service.start(inputOf({ clientEmail }));

            const second = await service.start(inputOf({ clientEmail }));

            expect(second).toEqual({
                ...first,
                createdClient: false,
                createdPortal: false,
            });
            expect(repository.createClient).toHaveBeenCalledTimes(1);
            expect(registration.create).toHaveBeenCalledTimes(1);
        },
    );

    it.each([
        ['выбрана другая организация', { clientId: 5 }],
        ['новая организация с другим названием', { clientName: 'Бета' }],
        ['email другой организации', { clientEmail: 'r@r.ru' }],
        [
            'название то же, но email незнакомый',
            { clientName: 'Альфа-Центр', clientEmail: 'new@alfa.ru' },
        ],
    ])(
        'портал у другой организации (%s) — 409 с её названием, ничего не записано',
        async (_name, patch) => {
            const { service, expectNothingWritten } = setup(
                [{ ...ROMASHKA }, { ...ALFA }],
                [{ id: 12n, domain: DOMAIN, clientId: 6n }],
            );

            const attempt = service.start(inputOf(patch));

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow('«Альфа-Центр»');
            expectNothingWritten();
        },
    );

    it('не домен — понятная ошибка ввода', async () => {
        const { service, expectNothingWritten } = setup();
        const attempt = service.start(inputOf({ domain: 'Ромашка' }));

        await expect(attempt).rejects.toBeInstanceOf(UserInputException);
        await expect(attempt).rejects.toThrow('не похоже на домен');
        expectNothingWritten();
    });

    it('организация не указана — ошибка ввода', async () => {
        const { service, expectNothingWritten } = setup();

        await expect(
            service.start(inputOf({ clientName: '   ' })),
        ).rejects.toBeInstanceOf(UserInputException);
        expectNothingWritten();
    });

    it('выбранной организации нет — 404', async () => {
        const { service, expectNothingWritten } = setup();

        await expect(
            service.start(inputOf({ clientId: 404 })),
        ).rejects.toBeInstanceOf(NotFoundException);
        expectNothingWritten();
    });
});
