/**
 * Конец и начало расшифровки для проверки «это продолжение?»: целые строки
 * (строка — реплика с меткой времени) общей длиной не больше предела.
 * Если ближайшая к краю строка сама длиннее предела — берётся её край по
 * знакам; текст без переводов строк режется по знакам.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Перевод строки между репликами в тексте для модели. */
const LINE_BREAK = '\n';

/** Непустые строки текста без крайних пробелов. */
const linesOf = (text: string): string[] =>
    text
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line !== '');

/**
 * Строки с одного края, пока влезают в предел вместе с переводами строк.
 * `lines` уже стоят в порядке от края вглубь текста.
 */
function takeFromEdge(lines: readonly string[], maxChars: number): string[] {
    const taken: string[] = [];
    let used = 0;
    for (const line of lines) {
        const next =
            used + line.length + (taken.length > 0 ? LINE_BREAK.length : 0);
        if (next > maxChars) break;
        taken.push(line);
        used = next;
    }

    return taken;
}

/** Последние строки текста общей длиной не больше `maxChars`. */
export function tailByLines(text: string, maxChars: number): string {
    const lines = linesOf(text);
    if (lines.length === 0 || maxChars <= 0) return '';
    const lastLine = lines[lines.length - 1];
    if (lastLine.length > maxChars)
        return lastLine.slice(-maxChars).trimStart();

    return takeFromEdge([...lines].reverse(), maxChars)
        .reverse()
        .join(LINE_BREAK);
}

/** Первые строки текста общей длиной не больше `maxChars`. */
export function headByLines(text: string, maxChars: number): string {
    const lines = linesOf(text);
    if (lines.length === 0 || maxChars <= 0) return '';
    if (lines[0].length > maxChars)
        return lines[0].slice(0, maxChars).trimEnd();

    return takeFromEdge(lines, maxChars).join(LINE_BREAK);
}
