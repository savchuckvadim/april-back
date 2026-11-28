import { renderCallPageLink } from './agent-analysis-text-render.util';

/**
 * Запись в таймлайн карточки ранней записи разговора из нескольких записей:
 * «этот звонок — часть разговора, полный разбор у последней записи». Тексты —
 * константами, по-русски, без внутренних кодов. Чистая функция: без DI,
 * Bitrix и Prisma.
 *
 * Записей в разговоре от двух до пяти, поэтому слово «записей» после числа
 * стоит в одной форме.
 */

/** Начало записи: что за звонок. */
export const CONVERSATION_NOTE_OPENING = 'Этот звонок — часть разговора из';

/** Слово после числа записей. */
export const CONVERSATION_NOTE_RECORDS_WORD = 'записей';

/** Почему записей несколько. */
export const CONVERSATION_NOTE_REASON =
    'связь прервалась, разговор продолжился следующим звонком';

/** Подводка к ссылке на разбор всего разговора. */
export const CONVERSATION_NOTE_FULL_ANALYSIS = 'Полный разбор разговора —';

/**
 * Текст записи в таймлайн ранней записи. Ссылка — на страницу разбора
 * главной записи, оформлена так же, как в обычном таймлайне разбора
 * (renderCallPageLink); адреса нет — запись без ссылки.
 */
export function renderConversationRecordNote(
    recordsCount: number,
    pageUrl: string | null,
): string {
    const head = `${CONVERSATION_NOTE_OPENING} ${recordsCount} ${CONVERSATION_NOTE_RECORDS_WORD}: ${CONVERSATION_NOTE_REASON}.`;

    return pageUrl
        ? `${head} ${CONVERSATION_NOTE_FULL_ANALYSIS} ${renderCallPageLink(pageUrl)}.`
        : head;
}
