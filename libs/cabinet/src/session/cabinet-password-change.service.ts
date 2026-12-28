import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { User } from 'generated/prisma';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { CABINET_TOKEN_NAMES } from '../domain/cabinet.constants';
import { CabinetThrottle } from '../infrastructure/cabinet-throttle';
import { PasswordHasher } from '../infrastructure/password-hasher';
import { CabinetTokenRepository } from '../persistence/cabinet-token.repository';
import { CabinetUserRepository } from '../persistence/cabinet-user.repository';
import { assertPasswordShape } from './cabinet-password.service';

/** Смена пароля: 5 неверных попыток за 15 минут. */
const CHANGE_LIMIT = 5;
const CHANGE_WINDOW_SECONDS = 15 * 60;

/**
 * Смена пароля вошедшим человеком. Нужен текущий пароль: кабинет, открытый
 * на чужом компьютере, не должен менять его молча.
 *
 * Почту смена не подтверждает — её подтверждает только ссылка из письма.
 * Все входы с сайта и ссылки на пароль из старых писем гаснут; новую сессию
 * тому, кто пароль сменил, открывает вызывающий.
 */
@Injectable()
export class CabinetPasswordChangeService {
    private readonly logger = new Logger(CabinetPasswordChangeService.name);

    constructor(
        private readonly users: CabinetUserRepository,
        private readonly tokens: CabinetTokenRepository,
        private readonly hasher: PasswordHasher,
        private readonly throttle: CabinetThrottle,
    ) {}

    async change(userId: bigint, current: string, next: string): Promise<User> {
        const throttleKey = `password-change:${userId}`;
        await this.throttle.hit(
            throttleKey,
            CHANGE_LIMIT,
            CHANGE_WINDOW_SECONDS,
            'Слишком много попыток — попробуйте через 15 минут или восстановите пароль',
        );
        const user = await this.users.findById(userId);
        if (!user) {
            throw new NotFoundException('Учётная запись не найдена');
        }
        // Не 401: для сайта это «сессия кончилась», а человек лишь ошибся.
        if (!(await this.hasher.verify(current, user.password))) {
            throw new UserInputException('Текущий пароль неверный');
        }
        assertPasswordShape(next);
        if (current === next) {
            throw new UserInputException('Новый пароль совпадает с текущим');
        }
        const updated = await this.users.replacePasswordHash(
            user.id,
            await this.hasher.hash(next),
        );
        await this.revokeAll(user.id);
        await this.throttle.reset(throttleKey);
        this.logger.log(`Пароль user:${user.id} сменён из кабинета`);
        return updated;
    }

    private async revokeAll(userId: bigint): Promise<void> {
        const { refresh, passwordReset, passwordSetup } = CABINET_TOKEN_NAMES;
        for (const name of [refresh, passwordReset, passwordSetup]) {
            await this.tokens.revokeAll(userId, name);
        }
    }
}
