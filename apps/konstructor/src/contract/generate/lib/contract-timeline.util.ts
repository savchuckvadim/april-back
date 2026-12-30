import {
    timelineLink,
    toSafeHref,
    toTimelineCommentDirect,
} from '@lib/bitrix/consts/timeline.consts';
import { sanitizeDiskName } from '../../../offer-word/lib/document-disk-name.util';

/** Расширение файла договора */
const DOCX = /\.docx$/i;

/**
 * Сколько знаков названия и номера попадает в имя. Имя файла на сервере —
 * до 255 байт, буква кириллицы занимает два.
 */
const TITLE_MAX_LENGTH = 60;
const NUMBER_MAX_LENGTH = 40;

/**
 * Имя файла договора на сервере и на Диске:
 * «Договор_<название>-<номер>-<счётчик>.docx». Имя техническое, без пробелов:
 * оно попадает в адрес ссылки, а читаемый текст ссылки собирает
 * {@link contractLinkText}. Знаки, запрещённые Диском, вычищает
 * {@link sanitizeDiskName}, как у КП и счёта. Косая черта в номере («15/А»)
 * становится дефисом: в пути файла она открывала бы новую папку, и на Диск
 * договор ушёл бы под именем «А-1.docx».
 */
export const contractFileName = (
    name: string,
    number: string | undefined,
    count: number,
): string => {
    const title = sanitizeDiskName(name, TITLE_MAX_LENGTH);
    const contractNumber = sanitizeDiskName(
        String(number ?? '').replace(/[\\/]+/g, '-'),
        NUMBER_MAX_LENGTH,
    );
    return contractNumber
        ? `Договор_${title}-${contractNumber}-${count}.docx`
        : `Договор_${title}-${count}.docx`;
};

/** Читаемый текст ссылки по имени файла: «Договор Юрист СТАР-11-2» */
export const contractLinkText = (fileName: string): string =>
    fileName.replace(DOCX, '').replace(/_+/g, ' ').trim();

/**
 * Комментарий таймлайна со ссылкой на договор для прямого вызова
 * `crm.timeline.comment.add`.
 *
 * Адрес ссылки — `DETAIL_URL` файла на Диске. Имя файла без пробелов, а
 * кириллицу кодирует {@link toSafeHref}, как ссылку на папку поставки:
 * адрес с пробелами («…/Договоры/Договор Юрист   СТАР-11.docx») вёл не на
 * файл (27.11.2026). Читаемое название — только текст ссылки.
 */
export const contractTimelineComment = (
    link: string,
    documentName: string,
): string =>
    toTimelineCommentDirect([
        `📝 ${timelineLink(toSafeHref(link), contractLinkText(documentName))}`,
    ]);
