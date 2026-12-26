import { HttpException, Logger } from '@nestjs/common';
import {
    account,
    ALFA,
    DOMAIN,
    membership,
    ownerOf,
    PASSWORD,
    portalRow,
    ROMASHKA,
    VERIFIED_AT,
} from './connection-rows.fixture';
import {
    CONFIRM_LINK,
    connectionWorld,
    PASSWORD_LINK,
    type WorldRows,
} from './connection-start.fixture';

/** Портал Ромашки: организация и портал уже есть, владельца ещё нет. */
const CONNECTED: WorldRows = {
    clients: [ROMASHKA],
    portals: [portalRow({ client_id: 5n })],
};

/** Другой человек Ромашки. */
const PETROV = account(30n, {
    name: 'Пётр',
    surname: 'Петров',
    email: 'petrov@r.ru',
    client_id: 5n,
});

/** Чем закончился отказ: код ответа и текст для человека. */
const refusalOf = async (attempt: Promise<unknown>) => {
    try {
        await attempt;
    } catch (error) {
        if (error instanceof HttpException) {
            return [error.getStatus(), error.message];
        }
        throw error;
    }
    throw new Error('Ожидали отказ');
};

describe('CabinetConnectionOwnerService (владелец при подключении)', () => {
    describe('назначает владельца', () => {
        it('новый портал: владелец заведён, ссылка — задать пароль', async () => {
            const { start, db } = connectionWorld();

            const started = await start({
                owner: ownerOf({
                    email: ' Anna@Company.ru ',
                    firstName: ' Анна ',
                    lastName: ' Смирнова ',
                    bitrixUserId: '7',
                }),
            });

            expect(started).toEqual({
                portalId: 101,
                domain: DOMAIN,
                clientId: 100,
                clientName: 'ООО Ромашка',
                createdClient: true,
                createdPortal: true,
                owner: {
                    membershipId: 'm-102',
                    name: 'Смирнова Анна',
                    email: 'anna@company.ru',
                    created: true,
                    emailVerified: false,
                    link: {
                        kind: 'password',
                        url: PASSWORD_LINK.url,
                        expiresAt: '2027-01-02T09:00:00.000Z',
                        emailSent: false,
                    },
                },
            });
            expect(db.users).toMatchObject([
                { id: 102n, email: 'anna@company.ru', client_id: 100n },
            ]);
            expect(db.members).toMatchObject([
                {
                    portalId: 101n,
                    userId: 102n,
                    role: 'owner',
                    bitrixUserId: '7',
                },
            ]);
        });

        it('портал был без организации: привязан к выбранной, владелец — на нём', async () => {
            const { start, db } = connectionWorld({
                clients: [ALFA],
                portals: [portalRow()],
            });

            expect(
                await start({ clientId: 6, owner: ownerOf() }),
            ).toMatchObject({
                portalId: 12,
                clientId: 6,
                createdClient: false,
                createdPortal: false,
                owner: { created: true, link: { kind: 'password' } },
            });
            expect(db.portals).toMatchObject([{ id: 12n, client_id: 6n }]);
            expect(db.users).toMatchObject([{ client_id: 6n }]);
            expect(db.members).toMatchObject([
                { portalId: 12n, role: 'owner' },
            ]);
        });

        it('участник портала становится владельцем — учётка и связь прежние', async () => {
            const { start, db, writes } = connectionWorld({
                ...CONNECTED,
                users: [account(20n, { client_id: 5n })],
                members: [
                    membership(20n, { role: 'member', bitrixUserId: '7' }),
                ],
            });

            const { owner } = await start({ clientId: 5, owner: ownerOf() });

            expect(owner).toMatchObject({
                membershipId: 'm-20',
                created: true,
            });
            expect(db.members).toMatchObject([
                { id: 'm-20', role: 'owner', bitrixUserId: '7' },
            ]);
            expect(writes.createUser).not.toHaveBeenCalled();
        });

        it('учётка без организации получает организацию портала', async () => {
            const { start, db, writes } = connectionWorld({
                ...CONNECTED,
                users: [account(20n)],
            });

            await start({ clientId: 5, owner: ownerOf() });

            expect(db.users).toMatchObject([{ id: 20n, client_id: 5n }]);
            expect(writes.createUser).not.toHaveBeenCalled();
        });

        it('прежний владелец со снятым доступом назначению не мешает', async () => {
            const { start } = connectionWorld({
                ...CONNECTED,
                users: [PETROV],
                members: [membership(30n, { revokedAt: VERIFIED_AT })],
            });

            const { owner } = await start({ clientId: 5, owner: ownerOf() });

            expect(owner).toMatchObject({
                name: 'Смирнова Анна',
                created: true,
            });
        });
    });

    describe('какую ссылку получает владелец', () => {
        it.each([
            ['пароля нет', 'password', PASSWORD_LINK.url, {}],
            [
                'пароля нет, хотя почта подтверждена',
                'password',
                PASSWORD_LINK.url,
                { email_verified_at: VERIFIED_AT },
            ],
            [
                'пароль есть, почта не подтверждена',
                'confirm',
                CONFIRM_LINK.url,
                { password: PASSWORD },
            ],
        ])('%s — %s', async (_name, kind, url, patch) => {
            const { start } = connectionWorld({
                ...CONNECTED,
                users: [account(20n, patch)],
            });

            const { owner } = await start({ clientId: 5, owner: ownerOf() });

            expect(owner?.link).toMatchObject({ kind, url });
        });

        it('пароль есть, почта подтверждена — ссылка не нужна', async () => {
            const { start, writes } = connectionWorld({
                ...CONNECTED,
                users: [
                    account(20n, {
                        password: PASSWORD,
                        email_verified_at: VERIFIED_AT,
                    }),
                ],
            });

            const { owner } = await start({ clientId: 5, owner: ownerOf() });

            expect(owner).toMatchObject({
                created: true,
                emailVerified: true,
                link: null,
            });
            expect(writes.issuePasswordLink).not.toHaveBeenCalled();
            expect(writes.issueConfirmLink).not.toHaveBeenCalled();
        });
    });

    describe('отказ — до первой записи: ни организации, ни портала', () => {
        it('почта или имя не годятся', async () => {
            const { start, expectNothingWritten } = connectionWorld();
            for (const [patch, message] of [
                [{ email: 'не почта' }, 'Укажите корректный email владельца'],
                [{ email: '' }, 'Укажите корректный email владельца'],
                [{ firstName: '  ' }, 'Укажите имя и фамилию владельца'],
                [{ lastName: '' }, 'Укажите имя и фамилию владельца'],
            ] as const) {
                expect(
                    await refusalOf(start({ owner: ownerOf(patch) })),
                ).toEqual([400, message]);
            }
            expectNothingWritten();
        });

        it.each([
            ['новую', { clientName: 'Бета' }],
            ['выбранную', { clientId: 5 }],
        ])(
            'подключаем %s организацию, а email занят учёткой другой — 409',
            async (_name, patch) => {
                const { start, expectNothingWritten } = connectionWorld({
                    clients: [ROMASHKA, ALFA],
                    users: [account(20n, { client_id: 6n })],
                });

                expect(
                    await refusalOf(start({ ...patch, owner: ownerOf() })),
                ).toEqual([
                    409,
                    'Этот email уже используется учётной записью другой организации — укажите другой адрес',
                ]);
                expectNothingWritten();
            },
        );

        it('владелец портала тот же, но его учётка в другой организации — 409', async () => {
            const { start, expectNothingWritten } = connectionWorld({
                clients: [ROMASHKA, ALFA],
                portals: [portalRow()],
                users: [account(20n, { client_id: 6n })],
                members: [membership(20n)],
            });

            const [status] = await refusalOf(
                start({ clientId: 5, owner: ownerOf() }),
            );

            expect(status).toBe(409);
            expectNothingWritten();
        });

        it('у портала другой владелец — 409 с его именем', async () => {
            const { start, expectNothingWritten } = connectionWorld({
                ...CONNECTED,
                users: [PETROV],
                members: [membership(30n)],
            });

            expect(
                await refusalOf(start({ clientId: 5, owner: ownerOf() })),
            ).toEqual([
                409,
                'У портала уже есть владелец — Петров Пётр. Передать права можно в шаге «Владелец»',
            ]);
            expectNothingWritten();
        });

        it('сотрудник Битрикс24 связан с другой учёткой — отказ как в разделе «Сотрудники»', async () => {
            const { start, expectNothingWritten } = connectionWorld({
                clients: [ROMASHKA],
                portals: [portalRow()],
                users: [PETROV],
                members: [
                    membership(30n, { role: 'member', bitrixUserId: '7' }),
                ],
            });

            expect(
                await refusalOf(
                    start({
                        clientId: 5,
                        owner: ownerOf({ bitrixUserId: '7' }),
                    }),
                ),
            ).toEqual([
                400,
                'Этот сотрудник Битрикс24 уже привязан к учётке: Петров Пётр (сотрудник)',
            ]);
            expectNothingWritten();
        });
    });

    describe('повторный вызов', () => {
        it('с теми же данными ничего не меняет и ссылок не выпускает', async () => {
            const { start, writes } = connectionWorld();
            const callsOf = () =>
                Object.values(writes).map(write => write.mock.calls.length);
            const first = await start({ owner: ownerOf() });
            const before = callsOf();

            const second = await start({
                owner: ownerOf({ email: 'ANNA@company.ru' }),
            });

            expect(second).toEqual({
                ...first,
                createdClient: false,
                createdPortal: false,
                owner: { ...first.owner, created: false, link: null },
            });
            expect(callsOf()).toEqual(before);
        });

        it('владельца добавили во второй раз — организация узнаётся по названию', async () => {
            const { start } = connectionWorld();
            const first = await start();

            expect(await start({ owner: ownerOf() })).toMatchObject({
                portalId: first.portalId,
                clientId: first.clientId,
                createdClient: false,
                createdPortal: false,
                owner: { created: true, link: { kind: 'password' } },
            });
        });
    });

    describe('организация и портал сохранены, а с владельцем не вышло', () => {
        const FAILED =
            'Организация и портал сохранены, но завести владельца до конца не получилось. Отправьте форму ещё раз или продолжите с шага «Владелец кабинета»';
        let log: jest.SpyInstance;

        beforeEach(() => {
            log = jest
                .spyOn(Logger.prototype, 'error')
                .mockImplementation(() => undefined);
        });
        afterEach(() => log.mockRestore());

        it('сбой при заведении — понятный ответ, повтор доводит до конца', async () => {
            const { start, db, writes } = connectionWorld();
            writes.createUser.mockRejectedValueOnce(new Error('connection'));

            expect(await refusalOf(start({ owner: ownerOf() }))).toEqual([
                500,
                FAILED,
            ]);
            expect(log).toHaveBeenCalled();

            expect(await start({ owner: ownerOf() })).toMatchObject({
                createdClient: false,
                createdPortal: false,
                owner: { created: true, link: { kind: 'password' } },
            });
            expect([db.clients.length, db.portals.length]).toEqual([1, 1]);
        });

        it('сорвалась только ссылка — при повторе владелец уже есть', async () => {
            const { start, writes } = connectionWorld();
            writes.issuePasswordLink.mockRejectedValueOnce(new Error('smtp'));

            expect(await refusalOf(start({ owner: ownerOf() }))).toEqual([
                500,
                FAILED,
            ]);
            expect((await start({ owner: ownerOf() })).owner).toMatchObject({
                created: false,
                link: null,
            });
        });

        it('пока сохраняли, владельцем стал другой — его не сменяем', async () => {
            const { start, db, writes } = connectionWorld({
                clients: [ROMASHKA],
                portals: [portalRow()],
                users: [PETROV],
            });
            writes.attachClient.mockImplementationOnce((_id, clientId) => {
                const [portal] = db.portals;
                portal.client_id = clientId;
                db.members.push(membership(30n));
                return Promise.resolve(portal);
            });

            const [status, message] = await refusalOf(
                start({ clientId: 5, owner: ownerOf() }),
            );

            expect(status).toBe(409);
            expect(message).toContain('уже есть владелец — Петров Пётр');
            expect(db.members).toMatchObject([{ id: 'm-30', role: 'owner' }]);
            expect(log).not.toHaveBeenCalled();
        });
    });
});
