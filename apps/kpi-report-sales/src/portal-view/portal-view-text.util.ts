/** Разбор служебных строк настроек вида отчёта: текст и дата. */

/** Строка настройки → непустой текст либо null. */
export function textOrNull(raw: unknown): string | null {
    return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
}

/** Строка настройки → ISO-дата либо null (пусто и нечитаемое — «не меняли»). */
export function isoOrNull(raw: unknown): string | null {
    const text = textOrNull(raw);
    if (text === null) return null;
    const time = Date.parse(text);
    return Number.isNaN(time) ? null : new Date(time).toISOString();
}
