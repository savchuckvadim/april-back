import {
    CABINET_ASSIGNABLE_ROLES,
    CABINET_ROLE_LABELS,
    CABINET_ROLES,
    cabinetLevelOfRole,
    isCabinetMemberRole,
    isCabinetRole,
} from '../cabinet.constants';

describe('роли кабинета', () => {
    it('участник — любая роль, кроме владельца и заявки', () => {
        expect(CABINET_ROLES.filter(role => isCabinetMemberRole(role))).toEqual(
            [...CABINET_ASSIGNABLE_ROLES],
        );
        expect(isCabinetMemberRole('owner')).toBe(false);
        expect(isCabinetMemberRole('pending')).toBe(false);
    });

    it('уровень доступа: владелец, участник, заявка без прав', () => {
        expect(cabinetLevelOfRole('owner')).toBe('owner');
        expect(cabinetLevelOfRole('director')).toBe('member');
        expect(cabinetLevelOfRole('member')).toBe('member');
        expect(cabinetLevelOfRole('pending')).toBe('frame');
    });

    it('у каждой роли есть подпись, и роль помещается в колонку', () => {
        for (const role of CABINET_ROLES) {
            expect(CABINET_ROLE_LABELS[role]).toMatch(/^[а-я ]+$/);
            expect(role.length).toBeLessThanOrEqual(16);
        }
        expect(isCabinetRole('director')).toBe(true);
        expect(isCabinetRole('boss')).toBe(false);
    });
});
