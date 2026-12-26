import { Injectable, Logger } from '@nestjs/common';
import {
    classifySmtpError,
    explainSmtpFailure,
    isMailReady,
    MailSender,
    MailSettingsService,
    smtpErrorInfo,
    SmtpFailureKind,
    SmtpNetworkProbe,
    SmtpPortProbe,
    SmtpPortState,
} from '@lib/mail';
import { VendorSettingsService } from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import type { MailTestOutcome } from '../mail-settings.types';

/** Порты исходящего SMTP: 465 — SSL, 587 — STARTTLS. */
const SMTP_PORTS = [465, 587] as const;

const PORT_STATE_TEXT: Record<SmtpPortState, string> = {
    open: 'открыт',
    timeout: 'нет ответа (закрыт или режется по пути)',
    refused: 'отклонён',
    error: 'ошибка соединения',
};

/** Сеть виновата — стоит проверить DNS и порты. */
const NETWORK_KINDS: ReadonlySet<SmtpFailureKind> = new Set(['connect', 'dns']);

/**
 * Тестовое письмо тем же отправителем, что ссылки на пароль. Отказ — с
 * причиной по-русски, в журнал и, если не удалось соединиться, с пробой DNS и
 * портов 465/587 с этого сервера.
 */
@Injectable()
export class MailSettingsTestService {
    private readonly logger = new Logger(MailSettingsTestService.name);

    constructor(
        private readonly vendor: VendorSettingsService,
        private readonly mail: MailSettingsService,
        private readonly sender: MailSender,
        private readonly probe: SmtpNetworkProbe,
    ) {}

    async test(email: string): Promise<MailTestOutcome> {
        const to = email.trim();
        this.vendor.refresh();
        const settings = await this.mail.current();
        if (!isMailReady(settings)) {
            return {
                ok: false,
                message:
                    'Почта не настроена: заполните сервер, порт, ящик и пароль в «Настройки → Почта».',
                details: [],
            };
        }
        try {
            await this.sender.send({
                to,
                subject: 'Проверка почты April',
                html: '<p>Это тестовое письмо из админки April: почта для ссылок на пароль и кодов подключения работает.</p>',
            });
        } catch (error) {
            return this.failure(to, settings, error);
        }
        return {
            ok: true,
            message: `Письмо отправлено на ${to} — проверьте ящик (и папку «Спам»).`,
            details: [],
        };
    }

    private async failure(
        to: string,
        target: { host: string; port: number },
        error: unknown,
    ): Promise<MailTestOutcome> {
        const smtp = smtpErrorInfo(error);
        const kind = classifySmtpError(smtp);
        const details = NETWORK_KINDS.has(kind)
            ? await this.networkDetails(target)
            : [];
        this.logger.warn(
            `Почта: тестовое письмо на ${to} не ушло через ${target.host}:${target.port} ` +
                `(${kind}, ${smtp.code ?? 'без кода'}): ${smtp.message}` +
                (details.length ? `\n${details.join('\n')}` : ''),
        );
        return {
            ok: false,
            message: `Письмо не ушло: ${explainSmtpFailure(kind, target)} Ответ: ${smtp.message}`,
            details,
        };
    }

    /** DNS и порты 465/587 с этого сервера + что поменять. */
    private async networkDetails(target: {
        host: string;
        port: number;
    }): Promise<string[]> {
        const ports = [...new Set<number>([target.port, ...SMTP_PORTS])];
        const [addresses, probes] = await Promise.all([
            this.probe.resolve(target.host),
            Promise.all(
                ports.map(port => this.probe.probePort(target.host, port)),
            ),
        ]);
        return [
            addresses.length
                ? `${target.host} → ${addresses.join(', ')}`
                : `${target.host} не находится в DNS с этого сервера`,
            ...probes.map(
                item =>
                    `порт ${item.port}: ${PORT_STATE_TEXT[item.state]}${item.detail ? ` (${item.detail})` : ''}`,
            ),
            portAdvice(target.port, probes),
        ];
    }
}

/** Совет по итогам проб портов. */
function portAdvice(current: number, probes: readonly SmtpPortProbe[]): string {
    const open = probes.filter(item => item.state === 'open');
    if (open.some(item => item.port === current)) {
        return `Порт ${current} открыт — соединение могло сорваться разово; повторите проверку.`;
    }
    const other = open[0];
    if (other) {
        return (
            `Порт ${other.port} открыт — поставьте порт ${other.port} ` +
            '(465 — SSL, 587 — STARTTLS) в «Настройки → Почта».'
        );
    }
    return (
        'Ни один почтовый порт не открыт с этого сервера — попросите хостинг ' +
        'открыть исходящие 465/587 или отправляйте письма через почтовый ' +
        'сервис с HTTP-API.'
    );
}
