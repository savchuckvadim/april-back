import { Response } from 'express';
import { User } from 'generated/prisma';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { CABINET_ACCESS_KEY } from '../../access/cabinet-access.constants';
import { CabinetConfig } from '../../config/cabinet.config';
import { CabinetContext } from '../../domain/cabinet-context';
import { CabinetSubject } from '../../domain/cabinet-subject';
import { CabinetPasswordChangeService } from '../../session/cabinet-password-change.service';
import { CabinetSessionService } from '../../session/cabinet-session.service';
import { CabinetPasswordChangeController } from '../cabinet-password-change.controller';

const USER = { id: BigInt(17) } as User;
const DTO = { currentPassword: 'Пароль2026', newPassword: 'Новый2027' };
const ACCOUNT: CabinetSubject = {
    kind: 'account',
    userId: BigInt(17),
    login: 'anna@company.ru',
};

const context = (subject: CabinetSubject): CabinetContext => ({
    subject,
    portal: null,
    level: 'member',
    membership: null,
});

function setup() {
    const passwords = { change: jest.fn().mockResolvedValue(USER) };
    const sessions = {
        open: jest.fn().mockResolvedValue({
            refreshToken: 'новый-refresh',
            refreshExpiresAt: new Date('2027-01-27T12:00:00Z'),
        }),
    };
    const res = { cookie: jest.fn(), clearCookie: jest.fn() };
    const controller = new CabinetPasswordChangeController(
        passwords as unknown as CabinetPasswordChangeService,
        sessions as unknown as CabinetSessionService,
        {
            cookieDomain: () => '.april-app.ru',
            cookieSecure: () => true,
        } as unknown as CabinetConfig,
    );
    const change = (subject: CabinetSubject) =>
        controller.change(context(subject), DTO, res as unknown as Response);
    return { passwords, sessions, res, change };
}

describe('CabinetPasswordChangeController', () => {
    it('без входа ручка закрыта', () => {
        const handler = Object.getOwnPropertyDescriptor(
            CabinetPasswordChangeController.prototype,
            'change',
        )?.value as object;
        expect(Reflect.getMetadata(CABINET_ACCESS_KEY, handler)).toBe('member');
    });

    it('меняет пароль того, кто вошёл, и оставляет его вошедшим', async () => {
        const { passwords, res, change } = setup();
        await expect(change(ACCOUNT)).resolves.toEqual({
            ok: true,
            signedIn: true,
        });
        expect(passwords.change).toHaveBeenCalledWith(
            BigInt(17),
            'Пароль2026',
            'Новый2027',
        );
        expect(res.cookie).toHaveBeenCalledWith(
            'april_cabinet_refresh',
            'новый-refresh',
            expect.objectContaining({ httpOnly: true, secure: true }),
        );
    });

    it('открытых порталов уже нет — пароль сменён, вход закрыт', async () => {
        const { sessions, res, change } = setup();
        sessions.open.mockResolvedValue(null);
        await expect(change(ACCOUNT)).resolves.toEqual({
            ok: true,
            signedIn: false,
        });
        expect(res.cookie).not.toHaveBeenCalled();
        expect(res.clearCookie).toHaveBeenCalled();
    });

    it.each<CabinetSubject>([
        { kind: 'platform', login: 'admin' },
        {
            kind: 'frame',
            bitrixUserId: '12',
            isAdmin: true,
            portal: { portalId: 2 },
            login: 'frame',
        },
    ])('вход не с сайта ($kind) — отказ', async subject => {
        const { passwords, change } = setup();
        await expect(change(subject)).rejects.toBeInstanceOf(
            UserInputException,
        );
        expect(passwords.change).not.toHaveBeenCalled();
    });
});
