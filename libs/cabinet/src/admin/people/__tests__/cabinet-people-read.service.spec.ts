import type { PortalEmployeesService } from '@lib/bx-department/services/portal-employees.service';
import { PasswordHasher } from '../../../infrastructure/password-hasher';
import type { CabinetMembershipRepository } from '../../../persistence/cabinet-membership.repository';
import type { CabinetTelegramBindingRepository } from '../../../persistence/cabinet-telegram-binding.repository';
import type { CabinetPeopleListsService } from '../cabinet-people-lists.service';
import { CabinetPeopleReadService } from '../cabinet-people-read.service';
import { PEOPLE_LIST_CODES } from '../people-lists.registry';
import { employee, lists, member, PORTAL } from './people.fixture';

describe('CabinetPeopleReadService', () => {
    let listByPortalId: jest.Mock;
    let service: CabinetPeopleReadService;

    beforeEach(() => {
        listByPortalId = jest.fn().mockResolvedValue([employee(7)]);
        service = new CabinetPeopleReadService(
            {
                listByPortal: jest.fn().mockResolvedValue([
                    member(1, {
                        bitrixUserId: '7',
                        user: { password: '$2b$12$hash' },
                    }),
                ]),
            } as unknown as CabinetMembershipRepository,
            {
                listActiveByPortal: jest.fn().mockResolvedValue([]),
            } as unknown as CabinetTelegramBindingRepository,
            { listByPortalId } as unknown as PortalEmployeesService,
            {
                read: jest.fn().mockResolvedValue(lists({ part_op: ['8'] })),
            } as unknown as CabinetPeopleListsService,
            new PasswordHasher(),
        );
    });

    it('собирает людей и описание списков; кодов настроек в ответе нет', async () => {
        const table = await service.read(PORTAL);
        expect(table.employeesError).toBeNull();
        expect(table.people.map(person => person.key)).toEqual([
            'bx:7',
            'bx:8',
        ]);
        expect(table.people[0].member?.hasPassword).toBe(true);
        expect(table.lists.map(list => list.code)).toEqual([
            ...PEOPLE_LIST_CODES,
        ]);
        expect(JSON.stringify(table)).not.toContain('_user_ids');
        expect(JSON.stringify(table)).not.toContain('$2b$');
        expect(listByPortalId).toHaveBeenCalledWith(12, false);
    });

    it('«обновить» идёт мимо кэша сотрудников', async () => {
        await service.read(PORTAL, true);
        expect(listByPortalId).toHaveBeenCalledWith(12, true);
    });

    it('Битрикс не ответил — причина по-русски, остальное отдаётся', async () => {
        listByPortalId.mockRejectedValue(new Error('ECONNRESET'));
        const table = await service.read(PORTAL);
        expect(table.employeesError).toContain('Битрикс24 не отдал');
        expect(table.employeesError).not.toContain('ECONNRESET');
        expect(table.people.map(person => person.key)).toEqual([
            'bx:7',
            'bx:8',
        ]);
    });

    it('у портала нет домена — в Битрикс не ходит', async () => {
        const table = await service.read({ ...PORTAL, domain: null });
        expect(table.employeesError).toContain('не задан домен');
        expect(listByPortalId).not.toHaveBeenCalled();
    });
});
