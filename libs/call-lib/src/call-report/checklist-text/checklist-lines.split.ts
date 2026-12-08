import { CHECKLIST_SUMMARY_START } from './checklist-lines.const';
import {
    CHECKLIST_VALUE_SEPARATOR,
    checklistLabelOf,
    type ChecklistLinePatterns,
} from './checklist-lines.patterns';
import { checklistLineStart } from './checklist-lines.start';

/**
 * Модель иногда пишет разбор чек-листа одной строкой (прод 08.12.2026, показ
 * на 20 минут): «1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓: …. 2. ЧТО ПРЕДЛОЖИЛИ —
 * ✓: …. ИТОГ: …». По пунктам такая строка не красилась, и блок целиком
 * рисовался цветом итога — красным при зелёных отметках внутри. Здесь строка
 * с несколькими пунктами режется на строки по одному пункту.
 *
 * Новый пункт начинается после конца предложения («.», «;», «!», «?», «…» и
 * пробел; точка самого номера пункта — «1. », «- 2. » — концом предложения
 * не считается):
 * - с названия блока анкеты и разделителя — с заглавной буквы, с номером или
 *   с отметкой («КОМПАНИЯ — …», «2. что предложили — …»); «…; клиент —
 *   исполнитель» посреди текста пунктом не считается;
 * - с очередного по счёту номера, когда блок не назван («2. Кто будет
 *   работать — …» после «1. …»): разделитель должен стоять в заголовке, до
 *   конца первого предложения.
 * Строка вывода («ИТОГ: …», с заглавной буквы) отрезается после последнего
 * пункта.
 *
 * Режется только строка, где пунктов два и больше: строка с одним пунктом
 * остаётся как есть. У отрезанных кусков «;» в конце снимается. Чистая
 * функция.
 */

/** Конец предложения: знак, закрывающие кавычки и скобки, пробел. */
const SENTENCE_END = /[.;!?…][»"”)\]]*\s+/gu;

/** Конец заголовка пункта без названия блока. */
const HEAD_END = /[.;!?…]/u;

/** Пробелы и «;» в конце отрезанного куска. */
const PIECE_TAIL = /[\s;]+$/u;

/** Сколько знаков начала куска хватает, чтобы узнать пункт. */
const START_PROBE_LENGTH = 200;

/** Первая буква текста — заглавная. */
function startsWithUpper(text: string): boolean {
    const letter = /\p{L}/u.exec(text);
    return letter !== null && /\p{Lu}/u.test(letter[0]);
}

/** Начало пункта: его номер (нет — null). */
interface ItemStart {
    readonly number: number | null;
}

/** Начало пункта посреди строки; не пункт — null. */
function innerItemStart(
    text: string,
    patterns: ChecklistLinePatterns,
    nextNumber: number,
): ItemStart | null {
    const probe = text.slice(0, START_PROBE_LENGTH);
    const start = checklistLineStart(probe);
    if (checklistLabelOf(start.rest, patterns) !== null) {
        const marked = start.number !== null || start.mark !== null;
        return marked || startsWithUpper(probe)
            ? { number: start.number }
            : null;
    }
    if (start.number !== nextNumber) return null;
    const head = start.rest.split(HEAD_END, 1)[0] ?? '';
    return CHECKLIST_VALUE_SEPARATOR.test(head)
        ? { number: start.number }
        : null;
}

/** Начало строки вывода посреди строки: «ИТОГ: …» с заглавной буквы. */
function innerSummaryStart(text: string): boolean {
    const probe = text.slice(0, START_PROBE_LENGTH);
    const start = checklistLineStart(probe);
    return (
        start.number === null &&
        start.mark === null &&
        startsWithUpper(probe) &&
        CHECKLIST_SUMMARY_START.test(start.rest)
    );
}

/** Строка начинается с пункта: номер, отметка или название блока. */
function startsWithItem(
    line: string,
    patterns: ChecklistLinePatterns,
): ItemStart | null {
    const start = checklistLineStart(line.slice(0, START_PROBE_LENGTH));
    const item =
        start.number !== null ||
        start.mark !== null ||
        checklistLabelOf(start.rest, patterns) !== null;
    return item ? { number: start.number } : null;
}

/**
 * «Предложение» — только номер пункта («1. », «- 2. »): его точка — не конец
 * предложения, резать после неё нельзя.
 */
function isNumberPrefix(sentence: string): boolean {
    const start = checklistLineStart(sentence);
    return start.number !== null && start.mark === null && start.rest === '';
}

/**
 * Строка разбора по одному пункту на строку: строка с несколькими пунктами
 * — её куски по порядку, остальные — как есть (одним элементом).
 */
export function splitPackedChecklistLine(
    line: string,
    patterns: ChecklistLinePatterns,
): string[] {
    const own = startsWithItem(line, patterns);
    let items = own === null ? 0 : 1;
    let lastNumber = own?.number ?? 0;
    let summaryAt: number | null = null;
    let sentenceFrom = 0;
    const cuts: number[] = [];
    for (const end of line.matchAll(SENTENCE_END)) {
        const at = (end.index ?? 0) + end[0].length;
        const sentence = line.slice(sentenceFrom, at);
        sentenceFrom = at;
        if (isNumberPrefix(sentence)) continue;
        const rest = line.slice(at);
        const item = innerItemStart(rest, patterns, lastNumber + 1);
        if (item !== null) {
            cuts.push(at);
            items += 1;
            lastNumber = item.number ?? lastNumber;
            summaryAt = null;
        } else if (summaryAt === null && innerSummaryStart(rest)) {
            summaryAt = at;
        }
    }
    if (items < 2) return [line];
    if (summaryAt !== null) cuts.push(summaryAt);
    return [0, ...cuts]
        .map((from, index) => line.slice(from, cuts[index] ?? line.length))
        .map(piece => piece.replace(PIECE_TAIL, '').trim())
        .filter(piece => piece !== '');
}
