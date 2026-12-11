import {
    PORTAL_APP_SETTING_EDITOR,
    type PortalAppSettingDescriptor,
    type PortalAppSettingEditor,
} from '../portal-app-settings.schema';
import { parseEventTags } from './event-tags.const';

/**
 * Проверка значения настройки с JSON-редактором (`editor` в реестре) перед
 * сохранением из админки.
 *
 * Потребители таких настроек битый JSON молча читают как «не задано» —
 * поэтому сохранять его нельзя: владелец видит «настроено», а действует
 * дефолт кода. Пустая строка — законное «пусто» и проходит как есть.
 */

/** Итог проверки: годное значение (уже то, что ляжет в БД) либо отказ. */
export type EditorSettingValueCheck =
    | {
          ok: true;
          /** Что сохранить: как прислали либо нормализованное. */
          value: string;
          /** Что отброшено при нормализации — для журнала. */
          warnings: string[];
      }
    | { ok: false; error: string };

type EditorDescriptor = Pick<PortalAppSettingDescriptor, 'code' | 'name'> & {
    editor: PortalAppSettingEditor;
};

/** Строка и столбец (с 1) символа по его смещению в тексте. */
const lineColumnAt = (
    text: string,
    offset: number,
): { line: number; column: number } => {
    const before = text.slice(0, Math.max(0, offset));
    const lines = before.split('\n');
    return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
};

/**
 * Где сломан JSON — словами. Смещение берётся из сообщения движка
 * («… at position 12»), конец текста — отдельной фразой.
 */
export const describeJsonError = (text: string, error: unknown): string => {
    const message = error instanceof Error ? error.message : String(error);
    const position = /position (\d+)/.exec(message);
    if (position) {
        const { line, column } = lineColumnAt(text, Number(position[1]));
        return `строка ${line}, столбец ${column} (${message})`;
    }
    if (/end of (JSON )?input/i.test(message)) {
        return `текст оборвался — не хватает закрывающей скобки или кавычки (${message})`;
    }
    return message;
};

const settingTitle = (descriptor: EditorDescriptor): string =>
    `«${descriptor.name}» (${descriptor.code})`;

/** Код записи каталога для предупреждения — как прислали, без проверки. */
const rawTagCode = (item: unknown): string =>
    typeof item === 'object' &&
    item !== null &&
    typeof (item as { code?: unknown }).code === 'string'
        ? (item as { code: string }).code.trim()
        : '';

/** Предзаполнение прислано (не пусто) — его потерю стоит отметить. */
const hasRawPrefill = (item: unknown): boolean =>
    typeof item === 'object' &&
    item !== null &&
    (item as { prefill?: unknown }).prefill !== undefined &&
    (item as { prefill?: unknown }).prefill !== null;

/**
 * Каталог признаков: разбор тем же {@link parseEventTags}, что у
 * потребителя, — сохраняется ровно то, что потребитель увидит. Записи,
 * которые разбор отбросил (негодный код или название, повтор кода,
 * автоматический признак, сверх предела), перечисляются в предупреждениях;
 * так же — вырезанное предзаполнение (поле не `UF_…`, сущность не компания).
 */
const normalizeEventTags = (
    descriptor: EditorDescriptor,
    parsed: unknown,
): EditorSettingValueCheck => {
    if (!Array.isArray(parsed)) {
        return {
            ok: false,
            error:
                `Настройка ${settingTitle(descriptor)}: ожидался JSON-массив ` +
                'признаков [{"code":…,"title":…}], получено другое значение.',
        };
    }
    const tags = parseEventTags(parsed);
    const accepted = new Set(tags.map(tag => tag.code));
    const warnings: string[] = [];
    parsed.forEach((item, index) => {
        const code = rawTagCode(item);
        // Разбор берёт первую ГОДНУЮ запись с кодом; повтор — уже нет.
        const [single] = parseEventTags([item]);
        if (single && accepted.has(code)) {
            accepted.delete(code);
            if (hasRawPrefill(item) && !single.prefill) {
                warnings.push(
                    `у записи №${index + 1} («${code}») отброшено предзаполнение`,
                );
            }
            return;
        }
        warnings.push(
            `запись №${index + 1}${code ? ` («${code}»)` : ''} отброшена`,
        );
    });
    return { ok: true, value: JSON.stringify(tags), warnings };
};

/**
 * Значение настройки с редактором перед записью в БД: непустое обязано
 * разбираться как JSON, иначе — отказ с местом ошибки; каталог признаков
 * дополнительно нормализуется.
 */
export function checkEditorSettingValue(
    descriptor: EditorDescriptor,
    value: string,
): EditorSettingValueCheck {
    if (!value.trim()) return { ok: true, value, warnings: [] };
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch (error) {
        return {
            ok: false,
            error:
                `Настройка ${settingTitle(descriptor)}: JSON не разбирается — ` +
                `${describeJsonError(value, error)}. Значение не сохранено.`,
        };
    }
    return descriptor.editor === PORTAL_APP_SETTING_EDITOR.eventTags
        ? normalizeEventTags(descriptor, parsed)
        : { ok: true, value, warnings: [] };
}
