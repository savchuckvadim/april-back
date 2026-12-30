import { countPictures } from '../../../pictures/picture-tags.util';
import type { PdfStyle } from '../style.util';

/**
 * Во сколько раз картинка крупнее кегля рядом: в письме она часть строки, во
 * фразе об акции первой попадает на глаза.
 */
export const PICTURE_SCALE = { line: 2, phrase: 2.8 } as const;

/** Воздух над и под картинкой, пт: картинки соседних строк не соприкасаются */
export const PICTURE_GAP = 1;

/** Кегль, если стиль его не задал: умолчание react-pdf */
const DEFAULT_FONT_SIZE = 18;

/** Кегль стиля в пунктах */
export const fontSizeOf = ({ fontSize }: PdfStyle): number =>
    typeof fontSize === 'number' ? fontSize : DEFAULT_FONT_SIZE;

/** Сторона картинки рядом с текстом этого кегля */
export const pictureSide = (
    fontSize: number,
    scale: number = PICTURE_SCALE.line,
): number => Math.round(fontSize * scale);

/**
 * Насколько картинки поднимают текст сверх обычных строк: каждая может стоять
 * на своей строке, поэтому считаем с запасом. Для оценок высоты до раскладки.
 */
export const picturesExtraHeight = (
    text: string,
    fontSize: number,
    lineHeight: number,
    scale: number = PICTURE_SCALE.line,
): number =>
    countPictures(text) *
    Math.max(
        0,
        pictureSide(fontSize, scale) + PICTURE_GAP * 2 - fontSize * lineHeight,
    );
