import { ConflictException, Logger } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { PasswordHasher } from '../../../infrastructure/password-hasher';
import { CabinetInviteService } from '../../../members/cabinet-invite.service';
import type {
    AddMemberInput,
    CabinetMembershipService,
} from '../../../members/cabinet-membership.service';
import { toMemberView } from '../../../members/cabinet-member.view';
import type {
    CabinetMembershipRepository,
    MembershipWithUser,
} from '../../../persistence/cabinet-membership.repository';
import type { CabinetEmailConfirmService } from '../../../session/cabinet-email-confirm.service';
import type { CabinetPasswordService } from '../../../session/cabinet-password.service';
import {
    type AddPersonInput,
    CabinetPeopleAddService,
} from '../cabinet-people-add.service';
import type { CabinetPeopleReadService } from '../cabinet-people-read.service';
import { buildPeople } from '../people.view';
import { lists, member, PLATFORM, REVOKED_AT } from './people.fixture';

const EXPIRES = new Date('2027-01-01T09:00:00Z');
const link = (path: string) => ({
    url: `https://site.test/auth/${path}/token`,
    expiresAt: EXPIRES,
    emailSent: false,
});

const person = (patch: Partial<AddPersonInput> = {}): AddPersonInput => ({
    email: 'new@company.ru',
    firstName: 'Анна',
    lastName: 'Смирнова',
    ...patch,
});

describe('CabinetPeopleAddService', () => {
    let rows: MembershipWithUser[];
    let add: jest.Mock;
    let setRole: jest.Mock;
    let issuePassword: jest.Mock;
    let issueConfirm: jest.Mock;
    let service: CabinetPeopleAddService;

    beforeEach(() => {
        rows = [];
        // Заводит как настоящий сервис: строка по email — новая или прежняя.
        add = jest.fn((_ctx: unknown, input: AddMemberInput) => {
            let row = rows.find(item => item.user.email === input.email);
            if (!row) {
                row = member(rows.length + 1, {
                    user: { email: input.email },
                });
                rows.push(row);
            }
            row.revokedAt = null;
            row.bitrixUserId = input.bitrixUserId ?? row.bitrixUserId;
            return Promise.resolve({
                member: toMemberView(row, () => false),
                user: row.user,
                isNewUser: true,
            });
        });
        setRole = jest.fn((id: string, role: string) => {
            const row = rows.find(item => item.id === id);
            if (row) row.role = role;
            return Promise.resolve(row);
        });
        issuePassword = jest.fn().mockResolvedValue(link('set-password'));
        issueConfirm = jest.fn().mockResolvedValue(link('confirm-email'));
        const members = { add } as unknown as CabinetMembershipService;
        service = new CabinetPeopleAddService(
            {
                listByPortal: jest.fn(() => Promise.resolve([...rows])),
                setRole,
            } as unknown as CabinetMembershipRepository,
            members,
            new CabinetInviteService(
                members,
                {
                    issueLink: issuePassword,
                } as unknown as CabinetPasswordService,
                new PasswordHasher(),
            ),
            {
                issueLink: issueConfirm,
            } as unknown as CabinetEmailConfirmService,
            {
                read: jest.fn(() =>
                    Promise.resolve({
                        people: buildPeople({
                            employees: [],
                            members: rows,
                            bindings: [],
                            lists: lists(),
                            hasPassword: () => false,
                        }),
                    }),
                ),
            } as unknown as CabinetPeopleReadService,
        );
    });

    it('заводит от имени платформы, роль — после добавления', async () => {
        const [result] = await service.add(
            PLATFORM,
            [
                person({
                    email: ' New@Company.ru ',
                    firstName: ' Анна ',
                    bitrixUserId: '7',
                    role: 'director',
                }),
            ],
            'none',
        );
        expect(add).toHaveBeenCalledWith(PLATFORM, {
            email: 'new@company.ru',
            firstName: 'Анна',
            lastName: 'Смирнова',
            bitrixUserId: '7',
        });
        expect(setRole).toHaveBeenCalledWith('m-1', 'director');
        expect(result).toMatchObject({
            email: 'new@company.ru',
            bitrixUserId: '7',
            ok: true,
            error: null,
            link: null,
            person: { key: 'bx:7', member: { id: 'm-1', role: 'director' } },
        });
    });

    it('роль не передана — прежняя не меняется', async () => {
        rows = [
            member(1, { role: 'dept_head', user: { email: 'new@company.ru' } }),
        ];
        const [result] = await service.add(PLATFORM, [person()], 'none');
        expect(setRole).not.toHaveBeenCalled();
        expect(result.person?.member?.role).toBe('dept_head');
    });

    it('владельцу роль не меняется', async () => {
        rows = [
            member(1, { role: 'owner', user: { email: 'new@company.ru' } }),
        ];
        const [result] = await service.add(
            PLATFORM,
            [person({ role: 'member' })],
            'none',
        );
        expect(setRole).not.toHaveBeenCalled();
        expect(result.ok).toBe(true);
    });

    it('пачка: отказ по одному не отменяет остальных', async () => {
        add.mockRejectedValueOnce(
            new ConflictException('Учётка другой организации'),
        );
        const results = await service.add(
            PLATFORM,
            [
                person({ email: 'first@company.ru' }),
                person({ email: 'не почта' }),
                person({ email: 'third@company.ru', lastName: '  ' }),
                person({ email: 'last@company.ru' }),
            ],
            'password',
        );
        expect(results.map(({ ok, error }) => [ok, error])).toEqual([
            [false, 'Учётка другой организации'],
            [false, 'Укажите корректный email'],
            [false, 'Укажите имя и фамилию'],
            [true, null],
        ]);
        expect(results[0]).toMatchObject({
            bitrixUserId: null,
            person: null,
            link: null,
        });
        expect(results[3].person?.member?.email).toBe('last@company.ru');
    });

    it('сбой — общий текст, подробности только в журнал', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        add.mockRejectedValueOnce(new Error('connection lost'));
        const [result] = await service.add(PLATFORM, [person()], 'none');
        expect(result.ok).toBe(false);
        expect(result.error).toContain('попробуйте ещё раз');
        expect(result.error).not.toContain('connection lost');
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });

    it('ссылка не выпустилась — человек заведён, и это видно', async () => {
        issueConfirm.mockRejectedValue(new UserInputException('Нет почты'));
        const [result] = await service.add(PLATFORM, [person()], 'confirm');
        expect(result).toMatchObject({ ok: false, link: null });
        expect(result.error).toBe('Доступ выдан, но не всё удалось. Нет почты');
        expect(result.person?.member?.id).toBe('m-1');
    });

    describe('письмо', () => {
        it('password — ссылка на пароль, в ответе и без письма', async () => {
            const [result] = await service.add(
                PLATFORM,
                [person()],
                'password',
            );
            expect(result.link).toEqual(link('set-password'));
            expect(issueConfirm).not.toHaveBeenCalled();
        });

        it('password — учётке с паролем ссылка не выпускается', async () => {
            rows = [
                member(1, {
                    user: {
                        email: 'new@company.ru',
                        password: '$2b$12$hash',
                    },
                }),
            ];
            const [result] = await service.add(
                PLATFORM,
                [person()],
                'password',
            );
            expect(result).toMatchObject({ ok: true, link: null });
            expect(issuePassword).not.toHaveBeenCalled();
        });

        it('confirm — ссылка подтверждения почты', async () => {
            const [result] = await service.add(PLATFORM, [person()], 'confirm');
            expect(result.link).toEqual(link('confirm-email'));
            expect(issuePassword).not.toHaveBeenCalled();
        });

        it('none — ни одной ссылки', async () => {
            const [result] = await service.add(PLATFORM, [person()], 'none');
            expect(result.link).toBeNull();
            expect(issuePassword).not.toHaveBeenCalled();
            expect(issueConfirm).not.toHaveBeenCalled();
        });
    });

    describe('один сотрудник Битрикса — одна учётка', () => {
        it('сотрудник занят другой учёткой — отказ с именем', async () => {
            rows = [member(1, { bitrixUserId: '7' })];
            const [result] = await service.add(
                PLATFORM,
                [person({ bitrixUserId: '7' })],
                'none',
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('Фамилия1 Имя');
            expect(add).not.toHaveBeenCalled();
        });

        it('два человека пачки с одним сотрудником — второй получает отказ', async () => {
            const results = await service.add(
                PLATFORM,
                [
                    person({ bitrixUserId: '7' }),
                    person({ email: 'other@company.ru', bitrixUserId: '7' }),
                ],
                'none',
            );
            expect(results.map(result => result.ok)).toEqual([true, false]);
        });

        it('один email на двоих — второй получает отказ', async () => {
            const results = await service.add(
                PLATFORM,
                [
                    person({ bitrixUserId: '7' }),
                    person({ email: 'NEW@company.ru', bitrixUserId: '8' }),
                ],
                'none',
            );
            expect(results.map(result => result.ok)).toEqual([true, false]);
            expect(rows[0].bitrixUserId).toBe('7');
        });

        it('email у учётки другого сотрудника — связь молча не переставляется', async () => {
            rows = [
                member(1, {
                    bitrixUserId: '5',
                    user: { email: 'new@company.ru' },
                }),
            ];
            const [result] = await service.add(
                PLATFORM,
                [person({ bitrixUserId: '7' })],
                'none',
            );
            expect(result.error).toContain('другому сотруднику');
            expect(add).not.toHaveBeenCalled();
        });

        it('заявку этого же человека заводит', async () => {
            rows = [
                member(1, {
                    role: 'pending',
                    bitrixUserId: '7',
                    user: { email: 'new@company.ru' },
                }),
            ];
            const [result] = await service.add(
                PLATFORM,
                [person({ bitrixUserId: '7' })],
                'none',
            );
            expect(result.ok).toBe(true);
        });

        it('снятый возвращается; его сотрудника успел занять другой — отказ', async () => {
            const revoked = member(1, {
                bitrixUserId: '7',
                revokedAt: REVOKED_AT,
                user: { email: 'new@company.ru' },
            });
            rows = [revoked];
            const [back] = await service.add(PLATFORM, [person()], 'none');
            expect(back.ok).toBe(true);

            rows = [
                { ...revoked, revokedAt: REVOKED_AT },
                member(2, { bitrixUserId: '7' }),
            ];
            const [refused] = await service.add(PLATFORM, [person()], 'none');
            expect(refused.error).toContain('Фамилия2 Имя');
        });
    });

    it('пустая и слишком большая пачка — отказ', async () => {
        const crowd = Array.from({ length: 51 }, (_, index) =>
            person({ email: `user${index}@company.ru` }),
        );
        for (const people of [[], crowd]) {
            await expect(
                service.add(PLATFORM, people, 'none'),
            ).rejects.toBeInstanceOf(UserInputException);
        }
        expect(add).not.toHaveBeenCalled();
    });
});
