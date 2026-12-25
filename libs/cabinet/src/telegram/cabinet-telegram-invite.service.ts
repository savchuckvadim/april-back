import { Injectable, Logger } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { RedisService } from '@lib/core/redis/redis.service';
import { CABINET_DEFAULTS } from '../domain/cabinet.constants';
import type { CabinetPortalRef } from '../domain/cabinet-context';
import type { TelegramPerson } from '../persistence/cabinet-telegram-binding.repository';
import { ClientTelegramBotClient } from './client-telegram-bot.client';
import {
    IssuedTelegramCode,
    newTelegramCode,
    StoredTelegramCode,
    telegramCodeKey,
    toIssuedCode,
} from './telegram-link-code';

/** «Человек → его действующий код»: по нему новая ссылка гасит прежнюю. */
const PERSON_KEY_PREFIX = 'cabinet:tg:invite-of:';
const TTL_SECONDS = CABINET_DEFAULTS.telegramInviteTtlDays * 86_400;

/**
 * Ссылка для Telegram, которую администратор April выпускает за человека и
 * передаёт ему: открыл — чат привязан. Живёт 7 дней, срабатывает один раз;
 * у человека на портале действует только последняя. Разбор `/start` общий
 * с кодами из кабинета — CabinetTelegramLinkService.consumeCode.
 */
@Injectable()
export class CabinetTelegramInviteService {
    private readonly logger = new Logger(CabinetTelegramInviteService.name);

    constructor(
        private readonly bot: ClientTelegramBotClient,
        private readonly redisService: RedisService,
    ) {}

    async issue(
        portal: CabinetPortalRef,
        person: TelegramPerson,
    ): Promise<IssuedTelegramCode> {
        const personKeys = personKeysOf(portal, person);
        if (personKeys.length === 0) {
            throw new UserInputException(
                'Не выбран человек, которому нужна ссылка для Telegram',
            );
        }
        if (!(await this.bot.isConfigured())) {
            throw new UserInputException(
                'Telegram-бот April ещё не подключён — задайте его в «Настройках приложения» → «Telegram-боты»',
            );
        }
        await this.revokePrevious(personKeys);

        const { code, key } = newTelegramCode('invite');
        const stored: StoredTelegramCode = {
            portalId: portal.id.toString(),
            bitrixUserId: person.bitrixUserId ?? null,
            userId: person.userId?.toString() ?? null,
            source: 'admin',
        };
        const redis = this.redisService.getClient();
        // Сначала «чья ссылка»: оборвётся посередине — лишнего кода не будет.
        for (const personKey of personKeys) {
            await redis.set(personKey, code, 'EX', TTL_SECONDS);
        }
        await redis.set(key, JSON.stringify(stored), 'EX', TTL_SECONDS);
        this.logger.log(
            `Portal ${portal.domain ?? portal.id}: выпущена ссылка для Telegram`,
        );
        return toIssuedCode(code, await this.bot.botUsername(), TTL_SECONDS);
    }

    private async revokePrevious(personKeys: readonly string[]): Promise<void> {
        const redis = this.redisService.getClient();
        for (const personKey of personKeys) {
            const previous = await redis.get(personKey);
            const key = previous ? telegramCodeKey(previous) : null;
            if (key) await redis.del(key);
        }
    }
}

/**
 * Человек известен по пользователю Битрикса, по учётке или по обоим сразу:
 * ссылку могли выпустить до того, как его завели, — гасится и такая.
 */
function personKeysOf(
    portal: CabinetPortalRef,
    person: TelegramPerson,
): string[] {
    const base = `${PERSON_KEY_PREFIX}${portal.id}`;
    return [
        ...(person.bitrixUserId ? [`${base}:bx:${person.bitrixUserId}`] : []),
        ...(person.userId ? [`${base}:user:${person.userId}`] : []),
    ];
}
