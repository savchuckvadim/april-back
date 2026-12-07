/**
 * Значения строк итогов разговора страницы звонка: «Результат звонка» и
 * «Что предлагали» (07.12.2026), цена, когда шаг. Только показ: разбор,
 * списки, бейджи и отчёты не меняются. Вынесены из
 * call-page-facts.presenter по лимиту файла. Чистые функции.
 */
import {
    CALL_REPORT_OUTCOME_ADVANCED,
    isAgreedStepInTask,
    isAgreedStepOfferCallType,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    CALL_PAGE_ADVANCED_OUTCOME_TITLES,
    CALL_PAGE_NOTHING_OFFERED_TITLE,
} from './call-page.const';
import { callPageTitleOf, rubTitle } from './call-page-titles.util';
import type {
    CallPageAnalysisView,
    CallPagePriceView,
} from './call-page.types';

const ADVANCED_TITLES: Readonly<Record<string, string | undefined>> =
    CALL_PAGE_ADVANCED_OUTCOME_TITLES;

/** Непустые части через `glue`. */
export const joinedTitle = (
    parts: readonly (string | null)[],
    glue: string,
): string => parts.filter((part): part is string => Boolean(part)).join(glue);

/** «2026-11-19» → «19.11.2026»; другой формат — как есть. */
function dateTitle(date: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : date;
}

/**
 * Когда шаг: время с цифры — «16.12.2026 в 11:00», словами — через запятую
 * («16.12.2026, первая половина дня»); без времени — только дата.
 */
export function whenTitle(date: string | null, time: string | null): string {
    const glue = time && /^\d/.test(time.trim()) ? ' в ' : ', ';
    return joinedTitle([date ? dateTitle(date) : null, time], glue);
}

/** Цена словами: сумма, срок, «по акции», продукт. */
export function priceTitle(price: CallPagePriceView): string {
    const period = price.periodMonths ? ` за ${price.periodMonths} мес.` : '';
    const promo = price.kind === 'promo' ? ', по акции' : '';
    const product = price.product ? ` — ${price.product}` : '';
    return `${rubTitle(price.amount)}${period}${promo}${product}`;
}

/**
 * «Результат звонка»: исход «продвинут» при назначенном шаге известного
 * продвигающего вида — подпись по виду шага («Назначен показ»); иначе —
 * подпись исхода, как раньше. Все порталы.
 */
export function callPageOutcomeTitle(
    view: Pick<CallPageAnalysisView, 'outcome' | 'nextStep'>,
): string | null {
    const step = view.nextStep;
    if (
        view.outcome === CALL_REPORT_OUTCOME_ADVANCED &&
        step?.set === true &&
        step.kind !== null
    ) {
        const title = ADVANCED_TITLES[step.kind];
        if (title !== undefined) return title;
    }
    return callPageTitleOf('outcome', view.outcome);
}

/**
 * «Что предлагали»: предложенное через запятую. Пусто — строки нет; при
 * правиле портала agreed_step у презентации, доработки и решения —
 * «ничего не предложили».
 */
export function callPageOfferedTitle(
    view: Pick<
        CallPageAnalysisView,
        'productsOffered' | 'rulesTag' | 'callType'
    >,
): string {
    const offered = view.productsOffered.join(', ');
    if (offered !== '') return offered;
    return isAgreedStepInTask(view.rulesTag) &&
        isAgreedStepOfferCallType(view.callType)
        ? CALL_PAGE_NOTHING_OFFERED_TITLE
        : '';
}
