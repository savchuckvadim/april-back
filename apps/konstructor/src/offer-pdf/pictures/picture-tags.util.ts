import { TEXT_PICTURES, type TextPicture } from './text-pictures';

/** Тег в тексте: слово в квадратных скобках */
const TAG = /\[([^[\]\n]{1,40})\]/g;

/** Регистр и пробелы у скобок значения не имеют: тег можно набрать руками */
const wordKey = (word: string): string => word.trim().toLowerCase();

const PICTURE_BY_WORD: ReadonlyMap<string, TextPicture> = new Map(
    TEXT_PICTURES.map(picture => [wordKey(picture.word), picture]),
);

/** Как картинка записана в тексте */
export const pictureTag = ({ word }: TextPicture): string => `[${word}]`;

/**
 * Текст кусками: строки и картинки на месте тегов. Незнакомое слово в
 * скобках («[1]», «[см. приложение]») остаётся текстом.
 */
export const splitPictures = (text: string): Array<string | TextPicture> => {
    const parts: Array<string | TextPicture> = [];
    let from = 0;
    for (const match of text.matchAll(TAG)) {
        const picture = PICTURE_BY_WORD.get(wordKey(match[1]));
        if (!picture) continue;
        if (match.index > from) parts.push(text.slice(from, match.index));
        parts.push(picture);
        from = match.index + match[0].length;
    }
    if (from < text.length) parts.push(text.slice(from));
    return parts;
};

/** Сколько картинок в тексте */
export const countPictures = (text: string): number =>
    splitPictures(text).filter(part => typeof part !== 'string').length;
