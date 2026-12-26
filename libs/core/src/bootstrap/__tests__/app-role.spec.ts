import {
    APP_ROLE_ENV,
    APP_ROLE_VALUES,
    AppRole,
    currentAppRole,
    isActiveRole,
    queuesWorkInRole,
    resolveAppRole,
} from '../app-role';

describe('resolveAppRole', () => {
    it('пустое значение — active (прод и локальный запуск ничего не задают)', () => {
        expect(resolveAppRole(undefined)).toBe(AppRole.ACTIVE);
        expect(resolveAppRole('')).toBe(AppRole.ACTIVE);
        expect(resolveAppRole('   ')).toBe(AppRole.ACTIVE);
    });

    it('принимает active, standby и rehearsal без учёта регистра и пробелов', () => {
        expect(resolveAppRole('active')).toBe(AppRole.ACTIVE);
        expect(resolveAppRole(' Standby ')).toBe(AppRole.STANDBY);
        expect(resolveAppRole('STANDBY')).toBe(AppRole.STANDBY);
        expect(resolveAppRole('rehearsal')).toBe(AppRole.REHEARSAL);
        expect(resolveAppRole(' Rehearsal')).toBe(AppRole.REHEARSAL);
    });

    it('незнакомое значение — ошибка с именем переменной и допустимыми значениями', () => {
        expect(() => resolveAppRole('prod')).toThrow(
            `${APP_ROLE_ENV}="prod" не распознан: допустимо active | standby | rehearsal`,
        );
    });

    it('опечатка в названии репетиции — ошибка, а не тихий прод', () => {
        expect(() => resolveAppRole('rehersal')).toThrow('не распознан');
    });
});

describe('isActiveRole', () => {
    it('рабочий прод — только active; резерв и репетиция — нет', () => {
        expect(isActiveRole(AppRole.ACTIVE)).toBe(true);
        expect(isActiveRole(AppRole.STANDBY)).toBe(false);
        expect(isActiveRole(AppRole.REHEARSAL)).toBe(false);
    });

    it('любая роль, кроме active, прав прода не получает', () => {
        const active = APP_ROLE_VALUES.filter(isActiveRole);
        expect(active).toEqual([AppRole.ACTIVE]);
    });
});

describe('queuesWorkInRole', () => {
    it('резерв очереди не разбирает, прод и репетиция — разбирают', () => {
        expect(APP_ROLE_VALUES.filter(queuesWorkInRole)).toEqual([
            AppRole.ACTIVE,
            AppRole.REHEARSAL,
        ]);
    });
});

describe('currentAppRole', () => {
    const original = process.env[APP_ROLE_ENV];

    afterEach(() => {
        if (original === undefined) {
            delete process.env[APP_ROLE_ENV];
        } else {
            process.env[APP_ROLE_ENV] = original;
        }
    });

    it('читает роль из окружения', () => {
        process.env[APP_ROLE_ENV] = 'standby';
        expect(currentAppRole()).toBe(AppRole.STANDBY);
        delete process.env[APP_ROLE_ENV];
        expect(currentAppRole()).toBe(AppRole.ACTIVE);
    });
});
