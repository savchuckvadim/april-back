import { Logger } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type { OfferPdfImage } from '../model/offer-pdf-document.model';
import { TEXT_PICTURES, type TextPicture } from './text-pictures';

const fileOf = ({ code }: TextPicture): string => `${code}.png`;

/**
 * Где лежат картинки. Из исходников — рядом, в `files/`; после `nest build`
 * `__dirname` это каталог бандла, туда файлы копирует правило assets из
 * nest-cli.json с путём от sourceRoot (так же, как шрифты).
 */
const pictureDirs = (baseDir: string): string[] => [
    join(baseDir, 'files'),
    join(baseDir, 'offer-pdf', 'pictures', 'files'),
];

/** Каталог, в котором есть первая картинка списка; нет ни в одном — null */
export const resolveTextPicturesDir = (
    baseDir: string = __dirname,
): string | null =>
    pictureDirs(baseDir).find(dir =>
        existsSync(join(dir, fileOf(TEXT_PICTURES[0]))),
    ) ?? null;

const logger = new Logger('OfferPdfTextPictures');
const cache = new Map<string, OfferPdfImage | null>();

const readPicture = (picture: TextPicture): OfferPdfImage | null => {
    const dir = resolveTextPicturesDir();
    try {
        if (!dir) throw new Error('каталога с картинками нет');
        return {
            format: 'png',
            data: readFileSync(join(dir, fileOf(picture))),
        };
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        logger.error(`Картинка «${picture.word}» не прочитана: ${reason}`);
        return null;
    }
};

/**
 * Файл картинки; читается один раз на процесс. Файла нет — null, причина
 * уходит в лог: документ печатается без картинки, текст остаётся.
 */
export const textPictureImage = (
    picture: TextPicture,
): OfferPdfImage | null => {
    const known = cache.get(picture.code);
    if (known !== undefined) return known;
    const image = readPicture(picture);
    cache.set(picture.code, image);
    return image;
};
