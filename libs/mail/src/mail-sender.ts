import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import {
    isMailReady,
    MailSettingsService,
    type ReadyMailSettings,
} from './mail-settings.service';

export interface OutgoingLetter {
    to: string;
    subject: string;
    html: string;
}

/** Нет сервера, порта, ящика или пароля — отправлять нечем. */
export class MailNotConfiguredError extends Error {
    constructor() {
        super('Почта не настроена: заполните «Настройки → Почта»');
        this.name = 'MailNotConfiguredError';
    }
}

interface LiveTransport {
    key: string;
    transporter: Transporter;
    /** Сколько писем сейчас уходит через этот транспорт. */
    sending: number;
    /** Настройки сменились: закрыть, когда уйдёт последнее письмо. */
    retired: boolean;
}

function createSmtpTransport(settings: ReadyMailSettings): Transporter {
    return createTransport({
        host: settings.host,
        port: settings.port,
        // 465 — implicit TLS; на нём secure:false вешает соединение
        // (сервер молча ждёт TLS-handshake, приветствия не шлёт)
        secure: settings.secure,
        requireTLS: !settings.secure,
        auth: { user: settings.login, pass: settings.password },
        // Без таймаутов nodemailer ждёт соединения до 2 минут — HTTP-ручки,
        // отправляющие письмо синхронно (выпуск кода подключения), висят
        // дольше nginx-таймаута: клиент видит вечный pending, а сервер
        // доделывает работу в фоне (живой инцидент 2026-07-21 с
        // задублированными кодами). Почтовый сбой должен быть БЫСТРЫМ:
        // вызывающий код обрабатывает его штатно (emailSent=false).
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    });
}

/**
 * Единый отправитель писем: транспорт собирается по действующим настройкам и
 * живёт, пока они не сменились.
 */
@Injectable()
export class MailSender implements OnModuleDestroy {
    private live: LiveTransport | null = null;

    constructor(private readonly settings: MailSettingsService) {}

    /**
     * @throws MailNotConfiguredError — настройки неполные
     * @throws Error — ошибка SMTP (как её отдал nodemailer)
     */
    async send(letter: OutgoingLetter): Promise<void> {
        const settings = await this.settings.current();
        if (!isMailReady(settings)) throw new MailNotConfiguredError();
        const transport = this.transportFor(settings);
        transport.sending += 1;
        try {
            await transport.transporter.sendMail({
                from: `"April" <${settings.from}>`,
                to: letter.to,
                subject: letter.subject,
                html: letter.html,
            });
        } finally {
            transport.sending -= 1;
            this.closeIfIdle(transport);
        }
    }

    onModuleDestroy(): void {
        if (this.live) this.retire(this.live);
        this.live = null;
    }

    private transportFor(settings: ReadyMailSettings): LiveTransport {
        const { host, port, login, password } = settings;
        const key = JSON.stringify([host, port, login, password]);
        if (this.live?.key === key) return this.live;
        const previous = this.live;
        this.live = {
            key,
            transporter: createSmtpTransport(settings),
            sending: 0,
            retired: false,
        };
        if (previous) this.retire(previous);
        return this.live;
    }

    private retire(transport: LiveTransport): void {
        transport.retired = true;
        this.closeIfIdle(transport);
    }

    private closeIfIdle(transport: LiveTransport): void {
        if (transport.retired && transport.sending === 0) {
            transport.transporter.close();
        }
    }
}
