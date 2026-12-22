/** Чем заменяется ключ в текстах от сервера оплат. */
export const APRIL_CONNECT_SECRET_MASK = '***';

/** Вычистка ключа из текста: (сырой текст) → текст без ключа. */
export type SecretRedactor = (text: string) => string;

/** Без ключа вычищать нечего. */
export const NO_REDACTION: SecretRedactor = text => text;

/**
 * Вычистка ключа из сырого текста от сервера (detail, error, version…):
 * сервер мог вернуть ключ эхом. Применять ДО любого обреза: обрезанный на
 * середине ключ уже не найти, и его начало ушло бы наружу.
 */
export function secretRedactor(secret: string): SecretRedactor {
    if (secret === '') return NO_REDACTION;
    return text => text.split(secret).join(APRIL_CONNECT_SECRET_MASK);
}
