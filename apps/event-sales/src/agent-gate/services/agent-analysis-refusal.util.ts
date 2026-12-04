import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR,
    CALL_REPORT_REFUSAL_COMPETITOR,
    CALL_REPORT_REFUSAL_PRICE,
    type CallReportRefusalCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';

/**
 * Причина отказа «цена» без разговора о цене при названном конкуренте —
 * «конкурент» (решение владельца 04.12.2026). Модель ставила «Цена
 * (рыночная)» на «у нас уже Консультант, смысла нет», хотя сама же писала
 * «цена не обсуждалась» и «конкуренты: КонсультантПлюс». Задание модели не
 * меняется — поправляет код при приёме разбора (normalizeAgentAnalysis),
 * через который идут все пути записи.
 *
 * Поправка срабатывает, только если всё сразу:
 * - причина отказа — «цена»;
 * - цена не обсуждалась: `priceDiscussed === false` и ни одной названной
 *   цены (`prices`); поля нет (старый разбор) — не знаем, не трогаем;
 * - клиент назвал конкурента: список `competitors` не пуст или у возражения
 *   тема «уже есть другая система».
 *
 * След поправки — строка в журнал и отметка `extra.refusalCorrected`
 * (что поставила модель и что стало) в разборе: её видно при переразборе.
 * Чистая идемпотентная функция: исходный dto не мутируется, условие не
 * выполнено — тот же объект.
 */

/** Ключ отметки поправки внутри `extra` разбора. */
export const REFUSAL_CORRECTED_MARK_KEY = 'refusalCorrected';

/** Отметка поправки причины отказа: что поставила модель и что стало. */
export interface RefusalCorrectedMark {
    from: CallReportRefusalCode;
    to: CallReportRefusalCode;
}

type RefusalFacts = Pick<
    AgentCallAnalysisDto,
    'priceDiscussed' | 'prices' | 'competitors' | 'objections'
>;

/** Цена в разговоре не обсуждалась — по явному признаку и без названных цен. */
const isPriceNotDiscussed = (dto: RefusalFacts): boolean =>
    dto.priceDiscussed === false && (dto.prices?.length ?? 0) === 0;

/** Клиент назвал конкурента: справочник конкурентов или тема возражения. */
const isCompetitorNamed = (dto: RefusalFacts): boolean =>
    (dto.competitors?.length ?? 0) > 0 ||
    (dto.objections ?? []).some(
        objection =>
            objection.topic === CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR,
    );

/** Чем подтверждён конкурент — для строки журнала. */
const competitorEvidence = (dto: RefusalFacts): string =>
    dto.competitors?.length
        ? `конкуренты: ${dto.competitors.join(', ')}`
        : `тема возражения ${CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR}`;

/**
 * Поправка причины отказа: «цена» → «конкурент», если цена не обсуждалась,
 * а конкурент назван. `where` — чей разбор, для журнала.
 */
export function correctPriceRefusal(
    where: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (
        dto.refusalCategory !== CALL_REPORT_REFUSAL_PRICE ||
        !isPriceNotDiscussed(dto) ||
        !isCompetitorNamed(dto)
    ) {
        return dto;
    }
    const mark: RefusalCorrectedMark = {
        from: CALL_REPORT_REFUSAL_PRICE,
        to: CALL_REPORT_REFUSAL_COMPETITOR,
    };
    logger.log(
        `Причина отказа ${mark.from} → ${mark.to}: цена не обсуждалась, ` +
            `клиент назвал конкурента (${competitorEvidence(dto)}; ${where})`,
    );
    return {
        ...dto,
        refusalCategory: CALL_REPORT_REFUSAL_COMPETITOR,
        extra: { ...(dto.extra ?? {}), [REFUSAL_CORRECTED_MARK_KEY]: mark },
    };
}
