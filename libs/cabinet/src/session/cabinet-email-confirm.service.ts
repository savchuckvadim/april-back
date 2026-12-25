import { Injectable, Logger } from '@nestjs/common';
import { User } from 'generated/prisma';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { CabinetConfig } from '../config/cabinet.config';
import {
    CABINET_DEFAULTS,
    CABINET_TOKEN_NAMES,
} from '../domain/cabinet.constants';
import { CabinetMailer } from '../infrastructure/cabinet-mailer.port';
import { CabinetThrottle } from '../infrastructure/cabinet-throttle';
import { maskEmail } from '../members/cabinet-member.view';
import {
    CabinetTokenRepository,
    generateOpaqueToken,
    hashOpaqueToken,
} from '../persistence/cabinet-token.repository';
import {
    CabinetUserRepository,
    normalizeEmail,
} from '../persistence/cabinet-user.repository';
import type { IssuedLink } from './issued-link';

export interface EmailConfirmState {
    valid: boolean;
    emailMasked: string | null;
}

/** Учётка с почтой, на которую выпускали ссылку. */
type UserWithEmail = User & { email: string };

const TOKEN = CABINET_TOKEN_NAMES.emailConfirm;

/** Обращений к одной ссылке за час: с запасом на почтовые проверщики. */
const LINK_LIMIT = 30;
const LINK_WINDOW_SECONDS = 3600;

const INVALID = 'Ссылка недействительна или уже использована — попросите новую';

/**
 * Подтверждение почты учётки по ссылке, без пароля. Ссылка живёт 7 дней,
 * одноразовая, в базе — только хэш; новая гасит прежние.
 *
 * Подтверждает кнопка на странице, а не открытие ссылки: почтовые
 * проверщики открывают ссылки сами. Ссылка помнит, на какую почту её
 * выпустили: сменили почту — прежняя ссылка больше не действует.
 */
@Injectable()
export class CabinetEmailConfirmService {
    private readonly logger = new Logger(CabinetEmailConfirmService.name);

    constructor(
        private readonly config: CabinetConfig,
        private readonly tokens: CabinetTokenRepository,
        private readonly users: CabinetUserRepository,
        private readonly mailer: CabinetMailer,
        private readonly throttle: CabinetThrottle,
    ) {}

    /** Новая ссылка (прежние гаснут) + письмо; ссылка в ответе — всегда. */
    async issueLink(user: User): Promise<IssuedLink> {
        if (!user.email) {
            throw new UserInputException(
                'У учётной записи нет email — подтверждать нечего',
            );
        }
        await this.tokens.revokeAll(user.id, TOKEN);
        const token = generateOpaqueToken();
        const expiresAt = new Date(
            Date.now() + CABINET_DEFAULTS.emailConfirmTtlDays * 86_400_000,
        );
        await this.tokens.save(
            user.id,
            TOKEN,
            token,
            expiresAt,
            emailMark(user.email),
        );

        const url = `${this.config.siteUrl()}/auth/confirm-email/${token}`;
        const emailSent = await this.mailer.sendEmailConfirm({
            to: user.email,
            name: user.name,
            url,
            expiresAt,
        });
        this.logger.log(
            `Ссылка подтверждения почты для user:${user.id} выпущена, письмо ${emailSent ? 'отправлено' : 'НЕ отправлено'}`,
        );
        return { url, expiresAt, emailSent };
    }

    /** Действует ли ссылка — для страницы; ничего не меняет. */
    async inspect(token: string): Promise<EmailConfirmState> {
        await this.hit(token);
        const user = await this.ownerOf(token);
        return { valid: user !== null, emailMasked: maskEmail(user?.email) };
    }

    /** Подтвердить почту: ссылка гаснет, повторно не сработает. */
    async confirm(token: string): Promise<void> {
        await this.hit(token);
        const user = await this.ownerOf(token);
        if (!user || (await this.tokens.consume(token, TOKEN)) === null) {
            throw new UserInputException(INVALID);
        }
        if (!(await this.users.confirmEmail(user.id, user.email))) {
            throw new UserInputException(INVALID);
        }
        this.logger.log(`Почта user:${user.id} подтверждена по ссылке`);
    }

    /** Чья ссылка; null — нет такой, истекла или почта с тех пор другая. */
    private async ownerOf(token: string): Promise<UserWithEmail | null> {
        const row = await this.tokens.findActive(token, TOKEN);
        if (!row) return null;
        const user = await this.users.findById(row.userId);
        return user && hasEmail(user) && row.abilities === emailMark(user.email)
            ? user
            : null;
    }

    private hit(token: string): Promise<void> {
        return this.throttle.hit(
            `email-confirm:${hashOpaqueToken(token)}`,
            LINK_LIMIT,
            LINK_WINDOW_SECONDS,
            'Слишком много запросов — попробуйте через час',
        );
    }
}

function hasEmail(user: User): user is UserWithEmail {
    return Boolean(user.email);
}

/** Отметка «на какую почту»: хэш адреса, формат колонки — список строк. */
function emailMark(email: string): string {
    return JSON.stringify([`email:${hashOpaqueToken(normalizeEmail(email))}`]);
}
