import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    ALFA,
    DOMAIN,
    ownerOf,
    portalRow,
    ROMASHKA,
} from './connection-rows.fixture';
import { connectionWorld } from './connection-start.fixture';

describe('CabinetConnectionStartService (начать подключение)', () => {
    it('новые организация и портал; домен и email приведены к одному виду', async () => {
        const { start, writes } = connectionWorld();

        const started = await start({
            domain: ' https://Company.bitrix24.ru/crm/deal/ ',
            clientName: ' ООО Ромашка ',
            clientEmail: ' R@R.ru ',
        });

        expect(started).toEqual({
            portalId: 101,
            domain: DOMAIN,
            clientId: 100,
            clientName: 'ООО Ромашка',
            createdClient: true,
            createdPortal: true,
            owner: null,
        });
        expect(writes.createClient).toHaveBeenCalledWith({
            name: 'ООО Ромашка',
            email: 'r@r.ru',
        });
        expect(writes.createPortal).toHaveBeenCalledWith({
            domain: DOMAIN,
            clientId: 100n,
        });
    });

    it('организация выбрана в списке — новая не создаётся', async () => {
        const { start, writes } = connectionWorld({ clients: [ALFA] });

        const started = await start({ clientId: 6, clientName: null });

        expect(started).toMatchObject({
            clientId: 6,
            clientName: 'Альфа-Центр',
            createdClient: false,
            createdPortal: true,
        });
        expect(writes.createClient).not.toHaveBeenCalled();
    });

    it('организация с таким email уже есть — берётся она', async () => {
        const { start } = connectionWorld({ clients: [ROMASHKA] });

        expect(
            await start({ clientName: 'Другое имя', clientEmail: 'R@r.ru' }),
        ).toMatchObject({
            clientId: 5,
            clientName: 'ООО Ромашка',
            createdClient: false,
            createdPortal: true,
        });
    });

    it('портал уже есть без организации — привязывается', async () => {
        const { start, writes } = connectionWorld({
            clients: [ALFA],
            portals: [portalRow()],
        });

        expect(await start({ clientId: 6 })).toEqual({
            portalId: 12,
            domain: DOMAIN,
            clientId: 6,
            clientName: 'Альфа-Центр',
            createdClient: false,
            createdPortal: false,
            owner: null,
        });
        expect(writes.attachClient).toHaveBeenCalledWith(12n, 6n);
        expect(writes.createPortal).not.toHaveBeenCalled();
    });

    it('портал уже у этой организации — ответ без изменений', async () => {
        const { start, expectNothingWritten } = connectionWorld({
            clients: [ALFA],
            portals: [portalRow({ client_id: 6n })],
        });

        expect(await start({ clientId: 6 })).toMatchObject({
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
            const { start, writes } = connectionWorld();
            const first = await start({ clientEmail });

            const second = await start({ clientEmail });

            expect(second).toEqual({
                ...first,
                createdClient: false,
                createdPortal: false,
            });
            expect(writes.createClient).toHaveBeenCalledTimes(1);
            expect(writes.createPortal).toHaveBeenCalledTimes(1);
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
        [
            'другое название и владелец с незнакомым email',
            { clientName: 'Бета', owner: ownerOf() },
        ],
    ])(
        'портал у другой организации (%s) — 409 с её названием, ничего не записано',
        async (_name, patch) => {
            const { start, expectNothingWritten } = connectionWorld({
                clients: [ROMASHKA, ALFA],
                portals: [portalRow({ client_id: 6n })],
            });

            const attempt = start(patch);

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow('«Альфа-Центр»');
            expectNothingWritten();
        },
    );

    describe('email организации не указан — берётся email владельца', () => {
        it('новая организация получает его в приведённом виде', async () => {
            const { start, writes } = connectionWorld();

            await start({ owner: ownerOf({ email: ' Anna@Company.ru ' }) });

            expect(writes.createClient).toHaveBeenCalledWith({
                name: 'ООО Ромашка',
                email: 'anna@company.ru',
            });
        });

        it('указан — остаётся указанный', async () => {
            const { start, writes } = connectionWorld();

            await start({ clientEmail: 'r@r.ru', owner: ownerOf() });

            expect(writes.createClient).toHaveBeenCalledWith({
                name: 'ООО Ромашка',
                email: 'r@r.ru',
            });
        });

        it('организация с таким email и названием уже есть — берётся она', async () => {
            const { start, writes } = connectionWorld({
                clients: [{ ...ROMASHKA, email: 'anna@company.ru' }],
            });

            expect(
                await start({ clientName: 'ооо ромашка', owner: ownerOf() }),
            ).toMatchObject({
                clientId: 5,
                clientName: 'ООО Ромашка',
                createdClient: false,
                createdPortal: true,
            });
            expect(writes.createClient).not.toHaveBeenCalled();
        });

        it.each([
            ['нового портала', []],
            ['портала без организации', [portalRow()]],
        ])(
            'email у организации с другим названием — для %s 409, ничего не записано',
            async (_name, portals) => {
                const { start, expectNothingWritten } = connectionWorld({
                    clients: [{ ...ALFA, email: 'anna@company.ru' }],
                    portals,
                });

                const attempt = start({ owner: ownerOf() });

                await expect(attempt).rejects.toBeInstanceOf(ConflictException);
                await expect(attempt).rejects.toThrow(
                    'Email владельца уже у организации «Альфа-Центр»',
                );
                expectNothingWritten();
            },
        );
    });

    it('не домен — понятная ошибка ввода', async () => {
        const { start, expectNothingWritten } = connectionWorld();
        const attempt = start({ domain: 'Ромашка', owner: ownerOf() });

        await expect(attempt).rejects.toBeInstanceOf(UserInputException);
        await expect(attempt).rejects.toThrow('не похоже на домен');
        expectNothingWritten();
    });

    it('организация не указана — ошибка ввода', async () => {
        const { start, expectNothingWritten } = connectionWorld();

        await expect(
            start({ clientName: '   ', owner: ownerOf() }),
        ).rejects.toBeInstanceOf(UserInputException);
        expectNothingWritten();
    });

    it('выбранной организации нет — 404', async () => {
        const { start, expectNothingWritten } = connectionWorld();

        await expect(
            start({ clientId: 404, owner: ownerOf() }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expectNothingWritten();
    });
});
