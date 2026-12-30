import type { RichTextRun } from '../rich-text';

/**
 * Слово строки с картинками: фрагменты без пробелов между собой. Картинка,
 * вплотную к которой стоит знак («[подарок]!»), лежит с ним в одном слове:
 * знак не уедет на следующую строку.
 */
export interface PictureWord {
    pieces: RichTextRun[];
    /** После слова стоит пробел */
    spaced: boolean;
}

/** Фрагменты абзаца словами: по ним строка с картинками собирается и переносится */
export const splitPictureWords = (
    runs: readonly RichTextRun[],
): PictureWord[] => {
    const words: PictureWord[] = [];
    let current: PictureWord = { pieces: [], spaced: false };
    const flush = (): void => {
        if (current.pieces.length > 0) words.push(current);
        current = { pieces: [], spaced: false };
    };
    for (const run of runs) {
        if (run.picture) {
            current.pieces.push(run);
            continue;
        }
        for (const part of run.text.split(/(\s+)/)) {
            if (!part) continue;
            if (part.trim()) {
                current.pieces.push({ ...run, text: part });
                continue;
            }
            current.spaced = true;
            flush();
        }
    }
    flush();
    return words;
};
