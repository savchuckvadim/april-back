import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { CabinetMembershipRepository } from '../../../persistence/cabinet-membership.repository';
import type { CabinetEmailConfirmService } from '../../../session/cabinet-email-confirm.service';
import type { CabinetTelegramInviteService } from '../../../telegram/cabinet-telegram-invite.service';
import { CabinetPeopleLinksService } from '../cabinet-people-links.service';
import { member, PLATFORM, PORTAL, REVOKED_AT } from './people.fixture';

describe('CabinetPeopleLinksService', () => {
    const rows = [
        member(1, { bitrixUserId: '7' }),
        member(2, { revokedAt: REVOKED_AT }),
    ];
    let findActiveByBitrix: jest.Mock;
    let issue: jest.Mock;
    let issueLink: jest.Mock;
    let service: CabinetPeopleLinksService;

    beforeEach(() => {
        findActiveByBitrix = jest.fn().mockResolvedValue(null);
        issue = jest.fn().mockResolvedValue({ code: 'CODE' });
        issueLink = jest.fn().mockResolvedValue({ url: 'https://site.test' });
        service = new CabinetPeopleLinksService(
            {
                listByPortal: jest.fn().mockResolvedValue(rows),
                findActiveByBitrix,
            } as unknown as CabinetMembershipRepository,
            { issue } as unknown as CabinetTelegramInviteService,
            { issueLink } as unknown as CabinetEmailConfirmService,
        );
    });

    it('Telegram по учётке — вместе с её сотрудником Битрикса', async () => {
        await service.telegramLink(PLATFORM, { membershipId: 'm-1' });
        expect(issue).toHaveBeenCalledWith(PORTAL, {
            userId: 1n,
            bitrixUserId: '7',
        });
    });

    it('Telegram по сотруднику — учётка не обязательна', async () => {
        await service.telegramLink(PLATFORM, { bitrixUserId: '9' });
        expect(issue).toHaveBeenLastCalledWith(PORTAL, {
            bitrixUserId: '9',
            userId: null,
        });
        findActiveByBitrix.mockResolvedValue(rows[0]);
        await service.telegramLink(PLATFORM, { bitrixUserId: '7' });
        expect(issue).toHaveBeenLastCalledWith(PORTAL, {
            bitrixUserId: '7',
            userId: 1n,
        });
    });

    it('нужно ровно одно: учётка или сотрудник', async () => {
        for (const target of [{}, { membershipId: 'm-1', bitrixUserId: '7' }]) {
            await expect(
                service.telegramLink(PLATFORM, target),
            ).rejects.toBeInstanceOf(UserInputException);
        }
        expect(issue).not.toHaveBeenCalled();
    });

    it('ссылка подтверждения почты — пользователю учётки', async () => {
        await service.emailConfirmLink(PLATFORM, 'm-1');
        expect(issueLink).toHaveBeenCalledWith(rows[0].user);
    });

    it('снятому доступу и незнакомой учётке ссылок нет', async () => {
        await expect(service.emailConfirmLink(PLATFORM, 'm-2')).rejects.toThrow(
            'Доступ снят',
        );
        await expect(
            service.telegramLink(PLATFORM, { membershipId: 'm-2' }),
        ).rejects.toThrow('Доступ снят');
        await expect(
            service.emailConfirmLink(PLATFORM, 'm-99'),
        ).rejects.toThrow('не найден');
        expect(issueLink).not.toHaveBeenCalled();
    });
});
