import { Injectable } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    VendorSettingChange,
    VendorSettingsService,
} from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import {
    MAIL_FROM_KEY,
    MAIL_HOST_KEY,
    MAIL_LOGIN_KEY,
    MAIL_PASSWORD_KEY,
    MAIL_PORT_KEY,
    MAIL_SETTING_KEYS,
    VENDOR_SECRET_MASK,
    vendorSettingOf,
} from '@lib/vendor-settings';
import type {
    MailSettingsStatus,
    MailSettingsUpdate,
} from '../mail-settings.types';
import { MailSettingsStatusService } from './mail-settings-status.service';

/**
 * Почта сохраняется только целиком: сначала проверяются все поля, потом
 * пишутся одной транзакцией.
 */
@Injectable()
export class MailSettingsSaveService {
    constructor(
        private readonly vendor: VendorSettingsService,
        private readonly statuses: MailSettingsStatusService,
    ) {}

    /** @throws UserInputException — не подошло хоть одно поле */
    async save(
        update: MailSettingsUpdate,
        updatedBy: string | null,
    ): Promise<MailSettingsStatus> {
        const host = update.host.trim();
        const login = update.login.trim();
        const entered = (update.password ?? '').trim();
        const password = entered === VENDOR_SECRET_MASK ? '' : entered;
        const changes: VendorSettingChange[] = [
            { key: MAIL_HOST_KEY, value: host },
            { key: MAIL_PORT_KEY, value: String(update.port) },
            { key: MAIL_LOGIN_KEY, value: login },
            // Пустой отправитель пишется ящиком: иначе подставился бы
            // отправитель из окружения от прежнего ящика.
            { key: MAIL_FROM_KEY, value: update.from?.trim() || login },
        ];
        this.assertValid(changes);
        if (password) {
            changes.push({ key: MAIL_PASSWORD_KEY, value: password });
        } else {
            await this.assertPasswordKept(host, login);
        }
        await this.vendor.saveMany(changes, updatedBy);
        return this.statuses.status();
    }

    /** Убрать почту из админки — снова действует окружение. */
    async reset(updatedBy: string | null): Promise<MailSettingsStatus> {
        await this.vendor.saveMany(
            MAIL_SETTING_KEYS.map(key => ({ key, value: null })),
            updatedBy,
        );
        return this.statuses.status();
    }

    private assertValid(changes: readonly VendorSettingChange[]): void {
        const problems = changes.flatMap(({ key, value }) => {
            const definition = vendorSettingOf(key);
            if (!value) return [`Заполните поле «${definition.label}»`];
            const problem = definition.validate?.(value);
            return problem ? [problem] : [];
        });
        if (problems.length) {
            throw new UserInputException([...new Set(problems)].join('; '));
        }
    }

    /** Сохранённый пароль годится только тому же серверу и ящику. */
    private async assertPasswordKept(
        host: string,
        login: string,
    ): Promise<void> {
        this.vendor.refresh();
        const [savedHost, savedLogin, savedPassword] = await this.vendor.views([
            MAIL_HOST_KEY,
            MAIL_LOGIN_KEY,
            MAIL_PASSWORD_KEY,
        ]);
        const same = (saved: string | null, next: string): boolean =>
            saved?.toLowerCase() === next.toLowerCase();
        if (
            !savedPassword.isSet ||
            !same(savedHost.value, host) ||
            !same(savedLogin.value, login)
        ) {
            throw new UserInputException(
                'Введите пароль ящика: сервер или ящик изменились',
            );
        }
    }
}
