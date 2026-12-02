import type { IBXContact } from '@/modules/bitrix';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx';
import {
    PresentationSurveyValues,
    stripSurveyTemplate,
    surveyTemplatesByCode,
} from '../../../shared/presentation-survey';

/** Стандартное поле контакта «Должность» (не UF). */
export const CONTACT_POST_FIELD = 'POST' as const satisfies keyof IBXContact;

/** Длина стандартного поля «Должность» в Битриксе. */
export const CONTACT_POST_MAX_LENGTH = 255;

const INTERLOCUTOR_POST = PBX_SALES_EVENT_FIELD_CODES.op_pres_interlocutor_post;

/**
 * Должность для стандартного поля контакта отчёта — пункт 1 «Отчёта о
 * презентации» («Должность собеседника»), решение владельца 02.12.2026.
 *
 * Пишется ТОЛЬКО в пустое поле: заполненную должность мог поставить
 * человек или интеграция, и ответ одного отчёта не вправе её перетирать.
 * В поле уходит то, что написал менеджер, без вопросов шаблона, одной
 * строкой и в длину поля.
 *
 * `null` — писать нечего: пункт не заполнен, должность уже стоит или после
 * снятия шаблона ответа не осталось.
 */
export function contactPostFromSurvey(
    contact: Record<string, unknown>,
    survey: PresentationSurveyValues,
): string | null {
    const answer = survey.talk.get(INTERLOCUTOR_POST);
    if (!answer) return null;

    const current = contact[CONTACT_POST_FIELD];
    if (typeof current === 'string' && current.trim()) return null;

    const text = surveyTemplatesByCode(INTERLOCUTOR_POST)
        .reduce(
            (value, template) => stripSurveyTemplate(value, template),
            answer,
        )
        .replace(/\s+/gu, ' ')
        .trim();
    return text ? text.slice(0, CONTACT_POST_MAX_LENGTH) : null;
}
