/** Выпущенная ссылка (пароль, подтверждение почты) и судьба письма с ней. */
export interface IssuedLink {
    url: string;
    expiresAt: Date;
    /** false — письмо не ушло: ссылку передают вручную. */
    emailSent: boolean;
}
