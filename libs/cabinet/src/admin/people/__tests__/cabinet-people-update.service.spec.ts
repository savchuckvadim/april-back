import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { CabinetMembershipService } from '../../../members/cabinet-membership.service';
import type {
    CabinetMembershipRepository,
    MembershipWithUser,
} from '../../../persistence/cabinet-membership.repository';
import type { CabinetPeopleReadService } from '../cabinet-people-read.service';
import {
    CabinetPeopleUpdateService,
    type PersonChange,
} from '../cabinet-people-update.service';
import { buildPeople } from '../people.view';
import { lists, member, PLATFORM, REVOKED_AT } from './people.fixture';

describe('CabinetPeopleUpdateService', () => {
    let rows: MembershipWithUser[];
    let setRole: jest.Mock;
    let setBitrixUser: jest.Mock;
    let approve: jest.Mock;
    let makeOwner: jest.Mock;
    let service: CabinetPeopleUpdateService;

    beforeEach(() => {
        rows = [
            member(1, { role: 'owner', bitrixUserId: '1' }),
            member(2, { bitrixUserId: '2' }),
            member(3, { role: 'pending', bitrixUserId: '3' }),
            member(4, {
                role: 'director',
                bitrixUserId: '4',
                revokedAt: REVOKED_AT,
            }),
        ];
        setRole = jest.fn().mockResolvedValue(undefined);
        setBitrixUser = jest.fn().mockResolvedValue(undefined);
        approve = jest.fn().mockResolvedValue({ role: 'member' });
        makeOwner = jest.fn().mockResolvedValue({ role: 'owner' });
        service = new CabinetPeopleUpdateService(
            {
                listByPortal: jest.fn(() => Promise.resolve(rows)),
                setRole,
                setBitrixUser,
            } as unknown as CabinetMembershipRepository,
            { approve, makeOwner } as unknown as CabinetMembershipService,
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

    const change = (id: string, patch: PersonChange) =>
        service.update(PLATFORM, id, patch);

    /** Отказ — ошибкой ввода с этим текстом, и ничего не записано. */
    const expectRefused = async (
        id: string,
        patch: PersonChange,
        message: string,
    ) => {
        const error: unknown = await change(id, patch).catch(
            (reason: unknown) => reason,
        );
        expect(error).toBeInstanceOf(UserInputException);
        expect((error as UserInputException).message).toContain(message);
        for (const write of [setRole, setBitrixUser, approve, makeOwner]) {
            expect(write).not.toHaveBeenCalled();
        }
    };

    it('назначает роль и возвращает строку человека', async () => {
        await expect(
            change('m-2', { role: 'dept_head' }),
        ).resolves.toMatchObject({ key: 'bx:2', member: { id: 'm-2' } });
        expect(setRole).toHaveBeenCalledWith('m-2', 'dept_head');
        expect(setBitrixUser).not.toHaveBeenCalled();
    });

    it('роль та же — ничего не пишет', async () => {
        await change('m-2', { role: 'member' });
        await change('m-1', { role: 'owner' });
        expect(setRole).not.toHaveBeenCalled();
        expect(makeOwner).not.toHaveBeenCalled();
    });

    it('владелец — передача прав', async () => {
        await change('m-2', { role: 'owner' });
        expect(makeOwner).toHaveBeenCalledWith(PLATFORM, 'm-2');
        expect(setRole).not.toHaveBeenCalled();
    });

    it('владельцу другую роль не поставить, пока права не переданы', async () => {
        await expectRefused(
            'm-1',
            { role: 'director' },
            'Сначала передайте права владельца другому человеку',
        );
    });

    it('снятому доступу роль не меняется, даже на владельца', async () => {
        for (const role of ['member', 'owner'] as const) {
            await expectRefused(
                'm-4',
                { role },
                'Доступ снят — сначала верните доступ',
            );
        }
    });

    it('заявку сначала принимает, потом ставит роль', async () => {
        await change('m-3', { role: 'group_head' });
        expect(approve).toHaveBeenCalledWith(PLATFORM, 'm-3');
        expect(setRole).toHaveBeenCalledWith('m-3', 'group_head');
        expect(approve.mock.invocationCallOrder[0]).toBeLessThan(
            setRole.mock.invocationCallOrder[0],
        );
    });

    it('заявка → владелец: принять и передать права', async () => {
        await change('m-3', { role: 'owner' });
        expect(approve).toHaveBeenCalled();
        expect(makeOwner).toHaveBeenCalledWith(PLATFORM, 'm-3');
    });

    it('приём заявки сделал человека владельцем — роль не понижается', async () => {
        approve.mockResolvedValue({ role: 'owner' });
        await change('m-3', { role: 'member' });
        expect(setRole).not.toHaveBeenCalled();
    });

    it('отказ общего сервиса доходит своим текстом, как ошибка ввода', async () => {
        approve.mockRejectedValue(
            new ConflictException('Учётка другой организации'),
        );
        const error: unknown = await change('m-3', { role: 'member' }).catch(
            (reason: unknown) => reason,
        );
        expect(error).toBeInstanceOf(UserInputException);
        expect((error as Error).message).toBe('Учётка другой организации');

        approve.mockRejectedValue(new NotFoundException('нет'));
        await expect(change('m-3', { role: 'member' })).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });

    it('связь: ставит свободного сотрудника и отвязывает', async () => {
        await change('m-2', { bitrixUserId: '77' });
        expect(setBitrixUser).toHaveBeenLastCalledWith('m-2', '77');
        await change('m-2', { bitrixUserId: null });
        expect(setBitrixUser).toHaveBeenLastCalledWith('m-2', null);
        expect(setRole).not.toHaveBeenCalled();
    });

    it('связь та же — ничего не пишет', async () => {
        await change('m-2', { bitrixUserId: '2' });
        expect(setBitrixUser).not.toHaveBeenCalled();
    });

    it('сотрудник занят — отказ с именем, роль тоже не меняется', async () => {
        await expectRefused(
            'm-2',
            { role: 'director', bitrixUserId: '1' },
            'Фамилия1 Имя (владелец)',
        );
        await expectRefused('m-2', { bitrixUserId: '3' }, 'Фамилия3 Имя');
    });

    it('связь снятой учётки свободна для другой', async () => {
        await change('m-2', { bitrixUserId: '4' });
        expect(setBitrixUser).toHaveBeenCalledWith('m-2', '4');
    });

    it('пустой запрос и незнакомая учётка — отказ', async () => {
        await expectRefused('m-2', {}, 'Нечего менять');
        await expectRefused('m-99', { role: 'member' }, 'не найден');
    });
});
