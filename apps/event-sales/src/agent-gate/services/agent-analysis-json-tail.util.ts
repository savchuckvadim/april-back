import { Logger } from '@nestjs/common';

/**
 * Хвост JSON в тексте разбора (прод 07.12.2026, звонок 5395): модель
 * дописывает в строковое поле ответа закрывающие символы своего же JSON —
 * «Суть разговора» кончалась на `"}`. Ответ разбирается строгим JSON.parse
 * без «починки», так что хвост — внутри значения строки, его присылает сама
 * модель. Срезается в конце текста: закрывающие `}` / `]` без пары в тексте
 * (с запятой между ними), а перед ними — кавычка без пары. Законная кавычка
 * цитаты («…сказал "нет".», «…"Гарант"») и парные скобки остаются.
 * Чистые функции, без DI.
 */

const CLOSERS: Readonly<Record<string, string>> = { '}': '{', ']': '[' };

const countOf = (text: string, char: string): number =>
    text.split(char).length - 1;

/** Последний символ — закрывающая скобка без пары в тексте. */
function endsWithUnpairedCloser(text: string): boolean {
    const last = text.at(-1);
    if (last === undefined) return false;
    const opener = CLOSERS[last];
    if (opener === undefined) return false;
    return countOf(text, last) > countOf(text, opener);
}

/** Текст без хвоста JSON; не строка или хвоста нет — значение как есть. */
export function stripJsonTail<T>(value: T): T {
    if (typeof value !== 'string') return value;
    let rest = value.trimEnd();
    let stripped = false;
    for (;;) {
        if (endsWithUnpairedCloser(rest)) {
            rest = rest.slice(0, -1).trimEnd();
            stripped = true;
            continue;
        }
        // Запятая между скобками хвоста: `"},` / `}, ]`.
        const beforeComma = rest.endsWith(',')
            ? rest.slice(0, -1).trimEnd()
            : null;
        if (beforeComma !== null && endsWithUnpairedCloser(beforeComma)) {
            rest = beforeComma;
            continue;
        }
        break;
    }
    if (!stripped) return value;
    // Кавычка перед скобками — только непарная: «сказал "да"}» её сохраняет.
    if (rest.endsWith('"') && countOf(rest, '"') % 2 === 1) {
        rest = rest.slice(0, -1).replace(/\\$/, '').trimEnd();
    }
    return rest as unknown as T;
}

/**
 * Хвосты JSON во всех строках разбора; `path` — имя поля для журнала
 * (`summary`, `sections[1].analysis`). Возвращает очищенную структуру и
 * пути изменённых полей. Исходное значение не мутируется.
 */
export function stripJsonTailsDeep<T>(
    value: T,
    path = '',
): { value: T; fields: string[] } {
    if (typeof value === 'string') {
        const next = stripJsonTail(value);
        return { value: next, fields: next === value ? [] : [path] };
    }
    if (Array.isArray(value)) {
        const fields: string[] = [];
        const items = (value as unknown[]).map((item, index) => {
            const result = stripJsonTailsDeep(item, `${path}[${index}]`);
            fields.push(...result.fields);
            return result.value;
        });
        return { value: items as unknown as T, fields };
    }
    if (value && typeof value === 'object') {
        const fields: string[] = [];
        const out: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            const result = stripJsonTailsDeep(
                item,
                path ? `${path}.${key}` : key,
            );
            fields.push(...result.fields);
            out[key] = result.value;
        }
        return { value: out as T, fields };
    }
    return { value, fields: [] };
}

/**
 * Шаг нормализации: хвосты срезаны — одна строка warn с номером
 * расшифровки и именами полей (текст клиента в журнал не пишется).
 */
export function stripAnalysisJsonTails<T>(
    transcriptionId: string,
    dto: T,
    logger: Logger,
): T {
    const { value, fields } = stripJsonTailsDeep(dto);
    if (fields.length === 0) return dto;
    logger.warn(
        `Хвост JSON срезан в конце текста разбора: ${fields.join(', ')} ` +
            `(transcription ${transcriptionId})`,
    );
    return value;
}
