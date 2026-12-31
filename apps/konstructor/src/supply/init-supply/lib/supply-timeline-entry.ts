import { RPA_HEADER_PREFIX } from '../services/rpa-timeline-comment/lib/rpa-comment-helper.service';

/** Запись ленты: о составе заявки или о папке документов. */
export interface SupplyTimelineEntry {
    /**
     * Имя записи внутри заявки: `main`, `v9001`, `v9001-c2`, `disk`. Одинаково
     * при каждой отправке, поэтому повторная находит прежнюю запись и правит её.
     */
    key: string;
    title: string;
    /** Текст в BB-коде, без заголовка. */
    description: string;
    /** Имена файлов записи о папке документов: их называет список изменений. */
    files?: readonly string[];
}

/** Первая запись заявки: АРМ, поставщик, покупатель и состав продажи. */
export const MAIN_ENTRY_KEY = 'main';

/** Запись со ссылкой на папку Диска. */
export const DISK_ENTRY_KEY = 'disk';

/**
 * Сколько знаков помещается в одну запись. Предел Битрикса в документации не
 * назван; текст таймлайна он хранит полем TEXT (65 535 байт, кириллица по два
 * байта), и 15 000 знаков занимают меньше половины.
 */
export const TIMELINE_ENTRY_LIMIT = 15_000;

/** Заголовок части длинной записи: «Поставка (продолжение)», «Поставка (продолжение 2)». */
const continuationTitle = (title: string, index: number): string =>
    `${title} (продолжение${index > 1 ? ` ${index}` : ''})`;

/** Заголовок записи без пометки о продолжении. */
export const baseTitleOf = (title: string): string =>
    title.replace(/ \(продолжение(?: \d+)?\)$/, '');

/** Разделы записи: каждый начинается своим заголовком. */
const sectionsOf = (description: string): string[] =>
    description.split(/\n\n(?=\[b\]\[color=)/);

/** Раздел длиннее записи режется по строкам, заголовок повторяется в каждой части. */
const cutSection = (section: string, limit: number): string[] => {
    if (section.length <= limit) return [section];
    const [head, ...lines] = section.startsWith(RPA_HEADER_PREFIX)
        ? section.split('\n')
        : ['', ...section.split('\n')];
    const parts: string[][] = [];
    let length = Infinity;
    for (const line of lines) {
        if (length + line.length + 1 > limit) {
            parts.push(head ? [head] : []);
            length = head.length;
        }
        parts[parts.length - 1].push(line);
        length += line.length + 1;
    }
    return parts.map(part => part.join('\n'));
};

/**
 * Длинная запись делится на несколько по границам разделов: огромный комплект
 * в одну может не поместиться. Продолжения получают свои ключи и пометку в
 * заголовке. Запись обычной длины остаётся как есть.
 */
export const splitTimelineEntry = (
    entry: SupplyTimelineEntry,
    limit: number = TIMELINE_ENTRY_LIMIT,
): SupplyTimelineEntry[] => {
    if (entry.description.length <= limit) return [entry];

    const parts: string[] = [];
    for (const section of sectionsOf(entry.description).flatMap(item =>
        cutSection(item, limit),
    )) {
        const last = parts[parts.length - 1];
        const joined = `${last}\n\n${section}`;
        if (last !== undefined && joined.length <= limit) {
            parts[parts.length - 1] = joined;
        } else {
            parts.push(section);
        }
    }
    return parts.map((description, index) =>
        index === 0
            ? { ...entry, description }
            : {
                  key: `${entry.key}-p${index + 1}`,
                  title: continuationTitle(entry.title, index),
                  description,
              },
    );
};
