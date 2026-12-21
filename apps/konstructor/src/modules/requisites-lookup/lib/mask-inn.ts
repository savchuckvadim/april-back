/**
 * Значение для лога: ИНН физлица и ИП (12 цифр) и ОГРНИП (15 цифр) считаются
 * персональными данными, оставляем четыре первые цифры. ИНН и ОГРН
 * организаций публичны и пишутся целиком.
 */
export function maskForLog(value: string | undefined): string {
    if (!value) return '-';
    if (/^\d{12}$/.test(value) || /^\d{15}$/.test(value)) {
        return `${value.slice(0, 4)}${'*'.repeat(value.length - 4)}`;
    }
    return value;
}
