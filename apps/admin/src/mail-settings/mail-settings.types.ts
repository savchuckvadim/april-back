import type { VendorSettingSource } from '@lib/vendor-settings';

export const MAIL_SOURCES = [
    'admin',
    'env',
    'none',
] as const satisfies readonly VendorSettingSource[];
export type MailSource = (typeof MAIL_SOURCES)[number];

/** Настройка почты глазами админки — без пароля. */
export interface MailSettingsStatus {
    /** Есть всё, чтобы отправлять: сервер, порт, ящик, пароль. */
    configured: boolean;
    source: MailSource;
    host: string | null;
    port: number | null;
    secure: boolean;
    login: string | null;
    passwordSet: boolean;
    from: string | null;
    warnings: string[];
    envAvailable: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
}

export interface MailSettingsUpdate {
    host: string;
    port: number;
    login: string;
    /** Пусто — оставить сохранённый. */
    password?: string | null;
    /** Пусто — как ящик. */
    from?: string | null;
}

export interface MailTestOutcome {
    ok: boolean;
    message: string;
    details: string[];
}
