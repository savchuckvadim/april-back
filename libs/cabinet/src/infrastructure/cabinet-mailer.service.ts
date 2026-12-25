import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailerService } from '@nestjs-modules/mailer';
import { render } from '@react-email/components';
import { CabinetEmailConfirmTemplate } from '@lib/mail/templates/cabinet-email-confirm.template';
import { CabinetPasswordLinkTemplate } from '@lib/mail/templates/cabinet-password-link.template';
import {
    CabinetMailer,
    EmailConfirmMail,
    MailTestResult,
    PasswordLinkMail,
} from './cabinet-mailer.port';
import { smtpErrorInfo } from './smtp-error.explain';

/** Отправитель писем по умолчанию — если в env нет SMTP_FROM. */
const DEFAULT_FROM = 'manager@april-app.ru';

/** Письмо к отправке: кому, о чём (для журнала), тема и вёрстка. */
interface OutgoingMail {
    to: string;
    about: string;
    subject: string;
    template: Parameters<typeof render>[0];
}

/** Адрес отправителя писем кабинета: SMTP_FROM или адрес по умолчанию. */
export function cabinetMailFrom(config: ConfigService): string {
    return (config.get<string>('SMTP_FROM') ?? '').trim() || DEFAULT_FROM;
}

/**
 * Письма кабинета через SMTP приложения (`MailerService` из
 * @nestjs-modules/mailer). Транспорт даёт приложение: в admin — модуль
 * модерации маркетплейса, в pbx — {@link CabinetMailTransportModule}.
 *
 * Нет транспорта или не задан MAIL_HOST — письмо «не ушло» (false), без
 * исключения: почтового сервера у April пока нет (07.11.2026), и это
 * штатное состояние, а не авария.
 */
@Injectable()
export class CabinetMailerService extends CabinetMailer {
    private readonly logger = new Logger(CabinetMailerService.name);

    constructor(
        private readonly config: ConfigService,
        @Optional() private readonly mailer?: MailerService,
    ) {
        super();
    }

    sendPasswordLink(mail: PasswordLinkMail): Promise<boolean> {
        return this.deliver({
            to: mail.to,
            about: 'со ссылкой на пароль',
            subject:
                mail.purpose === 'setup'
                    ? 'Доступ в кабинет April'
                    : 'Восстановление пароля к кабинету April',
            template: CabinetPasswordLinkTemplate({
                name: mail.name,
                url: mail.url,
                purpose: mail.purpose,
                expiresLabel: formatExpires(mail.expiresAt),
            }),
        });
    }

    sendEmailConfirm(mail: EmailConfirmMail): Promise<boolean> {
        return this.deliver({
            to: mail.to,
            about: 'с подтверждением почты',
            subject: 'Подтвердите почту для кабинета April',
            template: CabinetEmailConfirmTemplate({
                name: mail.name,
                url: mail.url,
                expiresLabel: formatExpires(mail.expiresAt),
            }),
        });
    }

    async sendTest(to: string): Promise<MailTestResult> {
        if (!this.mailer || !this.isConfigured()) {
            return {
                ok: false,
                error: 'Почта не настроена: в окружении нет MAIL_HOST (или у приложения нет почтового транспорта)',
            };
        }
        try {
            await this.mailer.sendMail({
                to,
                from: this.from(),
                subject: 'Проверка почты April',
                html: '<p>Это тестовое письмо из админки April: почта для ссылок на пароль и кодов подключения работает.</p>',
            });
            return { ok: true, error: null };
        } catch (error) {
            const smtp = smtpErrorInfo(error);
            return { ok: false, error: smtp.message, smtp };
        }
    }

    /** Письмо не ушло — false и запись в журнал, без исключения. */
    private async deliver(mail: OutgoingMail): Promise<boolean> {
        if (!this.mailer || !this.isConfigured()) {
            this.logger.warn(
                `Почта не настроена (MAIL_HOST) — письмо ${mail.about} для ${mail.to} не отправлено`,
            );
            return false;
        }
        try {
            await this.mailer.sendMail({
                to: mail.to,
                from: this.from(),
                subject: mail.subject,
                html: await render(mail.template),
            });
            return true;
        } catch (error) {
            this.logger.warn(
                `Письмо ${mail.about} для ${mail.to} не отправлено: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return false;
        }
    }

    private from(): string {
        return `"April" <${cabinetMailFrom(this.config)}>`;
    }

    private isConfigured(): boolean {
        return Boolean((this.config.get<string>('MAIL_HOST') ?? '').trim());
    }
}

function formatExpires(date: Date): string {
    const label = new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Moscow',
    }).format(date);
    return `до ${label} (МСК)`;
}
