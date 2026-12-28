import { Injectable, Logger } from '@nestjs/common';
import { render } from '@react-email/components';
import { MailSender } from '@lib/mail';
import { CabinetEmailConfirmTemplate } from '@lib/mail/templates/cabinet-email-confirm.template';
import { CabinetPasswordLinkTemplate } from '@lib/mail/templates/cabinet-password-link.template';
import {
    CabinetMailer,
    EmailConfirmMail,
    PasswordLinkMail,
} from './cabinet-mailer.port';

/** Письмо к отправке: кому, о чём (для журнала), тема и вёрстка. */
interface OutgoingMail {
    to: string;
    about: string;
    subject: string;
    template: Parameters<typeof render>[0];
}

/**
 * Письма кабинета через общий отправитель ({@link MailSender}). Почта не
 * настроена или письмо не ушло — false и запись в журнал, без исключения.
 */
@Injectable()
export class CabinetMailerService extends CabinetMailer {
    private readonly logger = new Logger(CabinetMailerService.name);

    constructor(private readonly sender: MailSender) {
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
                login: mail.to,
                portals: mail.portals,
                loginUrl: mail.loginUrl,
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

    /** Письмо не ушло — false и запись в журнал, без исключения. */
    private async deliver(mail: OutgoingMail): Promise<boolean> {
        try {
            await this.sender.send({
                to: mail.to,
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
