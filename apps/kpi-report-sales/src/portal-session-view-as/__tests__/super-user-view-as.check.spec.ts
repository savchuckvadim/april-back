import { BxSuperUserService } from '@lib/bx-department';
import { SuperUserViewAsCheck } from '../super-user-view-as.check';

const DOMAIN = 'april.bitrix24.ru';

describe('SuperUserViewAsCheck', () => {
    const makeCheck = (answer: boolean) => {
        const isSuperUser = jest.fn(() => Promise.resolve(answer));
        const check = new SuperUserViewAsCheck({
            isSuperUser,
        } as unknown as BxSuperUserService);
        return { check, isSuperUser };
    };

    it('суперпользователь портала — можно, id уходит в сервис числом', async () => {
        const { check, isSuperUser } = makeCheck(true);

        await expect(check.canViewAs(DOMAIN, '447')).resolves.toBe(true);
        expect(isSuperUser).toHaveBeenCalledWith(DOMAIN, 447);
    });

    it('не суперпользователь — нельзя', async () => {
        const { check } = makeCheck(false);

        await expect(check.canViewAs(DOMAIN, '99')).resolves.toBe(false);
    });

    it.each(['', '0', '-5', ' 12', '12 ', '1e3', '0x1f', '12abc', '4.5'])(
        'id «%s» — не Bitrix-id: нельзя, сервис не спрашивается',
        async sessionUserId => {
            const { check, isSuperUser } = makeCheck(true);

            await expect(check.canViewAs(DOMAIN, sessionUserId)).resolves.toBe(
                false,
            );
            expect(isSuperUser).not.toHaveBeenCalled();
        },
    );
});
