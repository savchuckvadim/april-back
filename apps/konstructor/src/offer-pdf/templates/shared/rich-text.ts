import { splitPictures } from '../../pictures/picture-tags.util';
import type { TextPicture } from '../../pictures/text-pictures';

/**
 * Разметка текста письма из старой версии: `<color>…</color>` — акцентный
 * цвет, `<bold>…</bold>` — жирный, `<red>…</red>` — красный. Переводы строк
 * — `\n` (в т. ч. записанные литералом «\\n», как хранили в БД).
 * Тег `[подарок]` ставит на своё место картинку (offer-pdf/pictures).
 */
export interface RichTextRun {
    text: string;
    color: boolean;
    bold: boolean;
    red: boolean;
    /** На месте фрагмента стоит картинка; текст у него пустой */
    picture?: TextPicture;
}

type RichTextFlag = 'color' | 'bold' | 'red';
type RichTextFlags = Record<RichTextFlag, boolean>;

const TAG_SPLIT = /(<\/?(?:color|bold|red)>)/;
const TAG_MATCH = /^<(\/?)(color|bold|red)>$/;
const NO_FLAGS: RichTextFlags = { color: false, bold: false, red: false };

/** Строка без разметки фрагментами: текст и картинки на месте тегов */
export const plainTextRuns = (
    text: string,
    flags: RichTextFlags = NO_FLAGS,
): RichTextRun[] =>
    splitPictures(text).map(piece =>
        typeof piece === 'string'
            ? { text: piece, ...flags }
            : { text: '', ...flags, picture: piece },
    );

/** В фрагментах есть картинка */
export const hasPictureRun = (runs: readonly RichTextRun[]): boolean =>
    runs.some(run => run.picture !== undefined);

export const parseRichText = (source: string): RichTextRun[] => {
    const text = source.replace(/\\n/g, '\n');
    const state: RichTextFlags = { ...NO_FLAGS };
    const runs: RichTextRun[] = [];
    for (const part of text.split(TAG_SPLIT)) {
        if (!part) continue;
        const tag = TAG_MATCH.exec(part);
        if (tag) {
            state[tag[2] as RichTextFlag] = tag[1] !== '/';
            continue;
        }
        runs.push(...plainTextRuns(part, state));
    }
    return runs;
};

/** Фрагмент печатается: в нём есть картинка или видимый текст */
const isVisible = (run: RichTextRun): boolean =>
    Boolean(run.picture) || run.text.trim().length > 0;

/**
 * Абзацы по переводам строк. Пустые строки между абзацами не создают
 * пустых абзацев — отступ между абзацами задаёт шаблон.
 */
export const splitRichTextParagraphs = (
    runs: RichTextRun[],
): RichTextRun[][] => {
    const paragraphs: RichTextRun[][] = [];
    let current: RichTextRun[] = [];
    const flush = (): void => {
        if (current.some(isVisible)) paragraphs.push(current);
        current = [];
    };
    for (const run of runs) {
        if (run.picture) {
            current.push(run);
            continue;
        }
        const lines = run.text.split('\n');
        lines.forEach((line, index) => {
            if (index > 0) flush();
            if (line.length > 0) current.push({ ...run, text: line });
        });
    }
    flush();
    return paragraphs;
};

export const parseRichTextParagraphs = (source: string): RichTextRun[][] =>
    splitRichTextParagraphs(parseRichText(source));
