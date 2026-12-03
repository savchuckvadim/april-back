import { PRESENTATION_REPORT_TEMPLATES } from './presentation-survey.report';
import {
    SURVEY_TEMPLATES,
    SurveyTemplate,
} from './presentation-survey.templates';

/**
 * Блок сводки: строка «ЗАГОЛОВОК: ответ» и строки-продолжения ответа.
 * `code` — пункт, к которому блок относится; `null` — текст без
 * узнаваемого заголовка (сводка старого формата или написанная руками).
 */
export interface SummaryBlock {
    readonly code: string | null;
    readonly text: string;
}

/**
 * Заголовок блока → код пункта. Узнаются заголовки ОБОИХ составов: прежняя
 * сводка «Хвоста» с карточки написана заголовками «Хвоста» («ЧТО
 * ПРЕДЛОЖИЛИ»), новая — заголовками отчёта («КОМПЛЕКТ И ЦЕНА»), а пункт у
 * них один и тот же — значит, и заменять его надо как один.
 */
const CODE_BY_TITLE: ReadonlyMap<string, string> = new Map(
    [...PRESENTATION_REPORT_TEMPLATES, ...SURVEY_TEMPLATES].map(template => [
        template.title,
        template.code,
    ]),
);

/** Код пункта, если строка начинается с узнаваемого заголовка. */
const headerCode = (line: string): string | null => {
    const text = line.trimStart();
    for (const [title, code] of CODE_BY_TITLE) {
        if (text.startsWith(`${title}:`)) return code;
    }
    return null;
};

/** Блоки сводки по пунктам в порядке шаблонов; пустые ответы пропущены. */
export function summaryBlocks(
    templates: readonly SurveyTemplate[],
    answers: ReadonlyMap<string, string>,
): SummaryBlock[] {
    const blocks: SummaryBlock[] = [];
    for (const template of templates) {
        const value = answers.get(template.code)?.trim();
        if (value) {
            blocks.push({
                code: template.code,
                text: `${template.title}: ${value}`,
            });
        }
    }
    return blocks;
}

/**
 * Разбор сводки на блоки. Строка с узнаваемым заголовком открывает новый
 * блок, остальные — продолжение предыдущего (ответы многострочны).
 * Текст до первого заголовка — отдельный блок без кода: его не трогают.
 */
export function parseSummaryBlocks(summary: string): SummaryBlock[] {
    const blocks: Array<{ code: string | null; lines: string[] }> = [];
    for (const line of summary.split(/\r?\n/u)) {
        const code = headerCode(line);
        const last = blocks[blocks.length - 1];
        if (code === null && last) {
            last.lines.push(line);
            continue;
        }
        blocks.push({ code, lines: [line] });
    }
    return blocks.map(block => ({
        code: block.code,
        text: block.lines.join('\n'),
    }));
}

/**
 * Прежняя сводка + свежие блоки: блок того же пункта ЗАМЕНЯЕТСЯ на месте,
 * новый пункт ДОПИСЫВАЕТСЯ в конец, всё прочее остаётся как было. Так
 * отчёт с одним пунктом не превращает полную сводку в одну строку.
 */
export function mergeSummaryBlocks(
    previous: string,
    fresh: readonly SummaryBlock[],
): string {
    const blocks = parseSummaryBlocks(previous);
    for (const block of fresh) {
        const index = blocks.findIndex(item => item.code === block.code);
        if (index >= 0) blocks[index] = block;
        else blocks.push(block);
    }
    return joinSummaryBlocks(blocks);
}

/** Блоки → текст сводки, построчно. */
export const joinSummaryBlocks = (blocks: readonly SummaryBlock[]): string =>
    blocks.map(block => block.text).join('\n');
