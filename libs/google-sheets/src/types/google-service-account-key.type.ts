/**
 * Ключ служебной учётной записи Google (JSON из консоли Google Cloud) —
 * только поля, нужные подписи JWT. Содержимое ключа в журнал не пишется;
 * наружу (админка) уходит только адрес учётной записи.
 */
export interface GoogleServiceAccountKey {
    type: string;
    client_email: string;
    private_key: string;
    private_key_id: string;
    token_uri: string;
}

/** Что админке можно знать о ключе: есть ли он и чей адрес. */
export interface GoogleServiceAccountInfo {
    present: boolean;
    /** Адрес учётной записи — ему клиент выдаёт права «Редактор». */
    clientEmail: string | null;
    /** Ключ есть, но не читается — текст для человека; иначе null. */
    problem: string | null;
}
