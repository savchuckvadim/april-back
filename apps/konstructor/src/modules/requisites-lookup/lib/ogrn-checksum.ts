/**
 * Контрольная цифра ОГРН (13 знаков): остаток от деления первых 12 цифр на 11,
 * для ОГРНИП (15 знаков): остаток от деления первых 14 цифр на 13; остаток
 * больше 9 берётся последней цифрой.
 */
export function isValidOgrn(value: string): boolean {
    if (!/^(\d{13}|\d{15})$/.test(value)) return false;
    const divider = value.length === 13 ? 11n : 13n;
    const body = BigInt(value.slice(0, -1));
    const check = Number((body % divider) % 10n);
    return check === Number(value.slice(-1));
}
