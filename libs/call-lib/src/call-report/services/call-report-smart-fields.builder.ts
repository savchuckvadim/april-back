import { Logger } from '@nestjs/common';
import { BitrixOwnerTypeId } from '@lib/bitrix';
import { IBXItem } from '@lib/bitrix/domain/crm/item/interface/item.interface';
import { CALL_REPORT_SPECIALIST_OTHER } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    CALL_REPORT_SMART_TITLE,
    splitTranscriptForSmart,
} from '../config/call-report-smart.config';
import { CallReportSmartFieldSet } from './call-report-smart-field-set';
import {
    CallReportSmartNullableFields,
    checklistAnalysisText,
} from './call-report-smart-nullable-fields';
import { CallReportSmartInfo } from './call-report-smart-resolver.service';
import {
    CALL_REPORT_SMART_FIVE_K_ITEM_CODES,
    CALL_REPORT_SMART_HVOST_STEP_CODES,
} from './call-report-smart-writer.const';
import {
    CallReportSmartItemInput,
    CallReportSmartWriteMode,
} from './call-report-smart-writer.types';

/**
 * Раскладка входа разбора по полям элемента смарта (какое поле каким
 * форматом) — вынесена из writer'а по лимиту файла; состав и порядок прежние.
 */

/**
 * Название элемента в духе записей телефонии:
 * «Исходящий звонок от 24.06.2026 15:02 · 12 мин». Без даты/длительности —
 * null: паспорта звонка в этом проходе нет (fallback решает сборка полей).
 */
export function buildCallReportSmartTitle(
    input: CallReportSmartItemInput,
): string | null {
    const direction =
        input.callDirection === 'incoming'
            ? 'Входящий звонок'
            : input.callDirection === 'outgoing'
              ? 'Исходящий звонок'
              : 'Звонок';
    const startedAt = input.callStartedAt
        ? new Date(input.callStartedAt)
        : null;
    const date =
        startedAt && !Number.isNaN(startedAt.getTime())
            ? startedAt.toLocaleString('ru-RU', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'Europe/Moscow',
              })
            : null;
    const minutes = input.durationSec
        ? `${Math.max(1, Math.round(input.durationSec / 60))} мин`
        : null;
    // Ни даты, ни длительности — паспорта звонка в этом проходе нет:
    // название не строим (решение о fallback принимает сборка полей).
    if (!date && !minutes) return null;
    return [
        direction,
        date ? `от ${date}` : null,
        minutes ? `· ${minutes}` : null,
    ]
        .filter(Boolean)
        .join(' ');
}

/** Запрос записи: поля и UF-ключи снятых полей (для повтора без сбросов). */
export interface CallReportSmartFieldsRequest {
    fields: Record<string, unknown>;
    resetKeys: readonly string[];
}

/**
 * Поля элемента по входу разбора; режим записи — явно. Создание: ставится
 * fallback-название, null-поля разбора не пишутся. Обновление: null-поля
 * разбора снимаются (смысл null — у CallReportSmartItemInput), undefined
 * поле не трогает.
 */
export function buildCallReportSmartFields(
    input: CallReportSmartItemInput,
    smartInfo: CallReportSmartInfo,
    logger: Logger,
    mode: CallReportSmartWriteMode,
): Partial<IBXItem> {
    return collectFields(input, smartInfo, logger, mode).toItemFields();
}

/** Те же поля и ключи снятых полей — для записи со страховкой сбросов. */
export function buildCallReportSmartRequest(
    input: CallReportSmartItemInput,
    smartInfo: CallReportSmartInfo,
    logger: Logger,
    mode: CallReportSmartWriteMode,
): CallReportSmartFieldsRequest {
    const set = collectFields(input, smartInfo, logger, mode);
    return {
        fields: set.toItemFields() as Record<string, unknown>,
        resetKeys: set.resetFieldKeys(),
    };
}

function collectFields(
    input: CallReportSmartItemInput,
    smartInfo: CallReportSmartInfo,
    logger: Logger,
    mode: CallReportSmartWriteMode,
): CallReportSmartFieldSet {
    const set = new CallReportSmartFieldSet(smartInfo, logger);
    const nullable = new CallReportSmartNullableFields(set, mode);
    // Название строится из паспорта звонка (дата/длительность), который
    // есть только у каркаса. Дописывающие проходы (ревизор, сверка
    // презентаций) паспорт не передают — им название трогать НЕЛЬЗЯ,
    // иначе карточка обезличивается («AI-анализ звонков: звонок #101»).
    const title = buildCallReportSmartTitle(input);
    if (title) set.setRaw('title', title);
    else if (mode === 'create') {
        set.setRaw(
            'title',
            `${CALL_REPORT_SMART_TITLE}: звонок #${input.activityId}`,
        );
    }

    // — Нативные связи смарта (работают при relations.parent у типа) —
    // РОДИТЕЛЬ-СДЕЛКА — только «ОП Основная» (решение владельца
    // 08.09.2026): раньше сюда шёл владелец звонка ЛЮБОЙ воронки, и в
    // карточке разбора стояла чужая сделка. Не нашли основную —
    // родителя не ставим вовсе (пусто честнее неверной связи).
    if (input.mainDealId) {
        set.setRaw(`parentId${BitrixOwnerTypeId.DEAL}`, input.mainDealId);
    }
    if (input.leadId) {
        set.setRaw(`parentId${BitrixOwnerTypeId.LEAD}`, input.leadId);
    }
    if (input.companyId) set.setRaw('companyId', input.companyId);
    if (input.contactId) set.setRaw('contactId', input.contactId);
    if (input.managerId) set.setRaw('assignedById', input.managerId);

    // — Идентификация звонка —
    set.set('ACTIVITY_ID', input.activityId);
    set.set('CALL_ID', input.callId);
    set.set(
        'CALL_DATE',
        input.callStartedAt instanceof Date
            ? input.callStartedAt.toISOString()
            : input.callStartedAt,
    );
    set.set('DURATION_SEC', input.durationSec);
    set.set('MANAGER', input.managerId);
    set.set('TRANSCRIPTION_ID', input.transcriptionId);

    // — Классификация —
    set.setEnum('CALL_TYPE', input.callType);
    set.setBool('PRODUCTIVE', input.productive);
    set.setEnum('INTERLOCUTOR_ROLE', input.interlocutorRole);
    // Специальности нет среди пунктов поля портала — «Другой специалист».
    set.setEnum('SPECIALIST', input.specialist, CALL_REPORT_SPECIALIST_OTHER);
    set.setEnum('SENTIMENT', input.sentiment);

    // — Следующий шаг —
    set.setBool('NEXT_STEP_SET', input.nextStepSet);
    set.set('NEXT_STEP', input.nextStep);
    set.set('NEXT_STEP_DATE', input.nextStepDate);

    // — Событийные флаги и справочники —
    set.setBool('PRICE_DISCUSSED', input.priceDiscussed);
    set.setBool('COMPETITOR_MENTIONED', input.competitorMentioned);
    set.setMultiEnum('COMPETITORS', input.competitors);
    set.setMultiEnum('OBJECTION_CATEGORIES', input.objectionCategories);
    set.setMultiEnum('RISK_FLAGS', input.riskFlags);
    set.setEnum('REFUSAL_CATEGORY', input.refusalCategory);

    // — Метрики речи —
    set.set('TALK_RATIO_PCT', input.talkRatioPct);
    set.set('QUESTIONS_COUNT', input.questionsCount);

    // — Связи с воронками (crm-поля: ссылка в формате поля) —
    set.setCrmDeal('DEAL_MAIN', input.mainDealId);
    set.setCrmDeal('DEAL_PRESENTATION', input.presentationDealId);
    set.setCrmDeal('DEAL_XO', input.xoDealId);

    // — Привязка к спискам отчётности —
    set.set('KPI_ITEM_ID', input.kpiItem?.itemId);
    set.setEnum('KPI_ITEM_STATUS', input.kpiItem?.status);
    set.set('HISTORY_ITEM_ID', input.historyItem?.itemId);
    set.setEnum('HISTORY_ITEM_STATUS', input.historyItem?.status);
    set.set('RELATED_REPORTS', input.relatedReports);

    // — Содержание —
    set.set('SUMMARY', input.summary);
    // «Не оценивалось» (правило холодного звонка) — null: снять.
    nullable.bool('NEEDS_FOUND', input.needsFound);
    set.set('NEEDS', input.needs);
    set.setBool('PRESENTATION_DONE', input.presentationDone);
    // Чек-листы «Хвост» и 5К: null («снят правилом / не оценён») при
    // обновлении снимает поле, иначе в карточке оставался прошлый разбор.
    nullable.bool('HVOST_DONE', input.hvostDone);
    nullable.bool('FIVE_K_DONE', input.fiveKDone);
    nullable.checklist(CALL_REPORT_SMART_HVOST_STEP_CODES, input.hvostSteps);
    nullable.checklist(CALL_REPORT_SMART_FIVE_K_ITEM_CODES, input.fiveKItems);
    // Краткие версии в полях (ужаты до <700 байт — row size), полные
    // тексты AI-разбора живут в таймлайне элемента. Не оценивался —
    // «Не оценивался» (решение владельца 03.12.2026).
    nullable.shortText(
        'HVOST_ANALYSIS',
        checklistAnalysisText(
            input.hvostDone,
            input.hvostSteps,
            input.hvostAnalysis,
        ),
    );
    nullable.shortText(
        'FIVE_K_ANALYSIS',
        checklistAnalysisText(
            input.fiveKDone,
            input.fiveKItems,
            input.fiveKAnalysis,
        ),
    );
    set.setShortText('HVOST_MANAGER', input.hvostManager);
    set.setShortText('FIVE_K_MANAGER', input.fiveKManager);
    set.setBool('AUDIT_MISMATCH', input.auditMismatch);
    set.setShortText('AUDIT_POINTS', input.auditPoints);
    set.setShortText('AUDIT_SUMMARY', input.auditSummary);
    // Причина отказа: AI · менеджер · расхождение · объяснение.
    set.setShortText('REFUSAL_REASON_AI', input.refusalReasonAi);
    set.setShortText('REFUSAL_REASON_MANAGER', input.refusalReasonManager);
    set.setBool('REFUSAL_MISMATCH', input.refusalMismatch);
    set.setShortText('REFUSAL_REASON_NOTE', input.refusalReasonNote);
    set.set('PRODUCTS_OFFERED', input.productsOffered);
    set.set('OBJECTIONS', input.objections);
    set.set('OBJECTIONS_HANDLING', input.objectionsHandling);

    // Полей RESUME_GIGACHAT / RECOMENDATION_GIGACHAT в смарте больше нет
    // (03.11.2026): контур выключен, место отдано полям методики.

    // — Итоговая оценка —
    set.set('SCORE', input.score);
    set.set('WEIGHTED_SCORE', input.weightedScore);
    set.set('SCRIPT_COMPLIANCE', input.scriptCompliance);
    // Методика и ограничители (01.11.2026): сводка в полях, пункты — в таймлайне.
    set.set('METHODOLOGY', input.methodology);
    set.set('CHECKPOINTS_DONE', input.checkpointsDone);
    set.set('CHECKPOINTS_TOTAL', input.checkpointsTotal);
    set.set('SPIRALS_FULL', input.spiralsFull);
    set.set('DEAL_PROGRESS', input.dealProgress);
    set.setShortText('CAPS_APPLIED', input.capsApplied);
    set.setEnum('COACHING_PRIORITY', input.coachingPriority);
    set.set('SCORE_EXPLANATION', input.scoreExplanation);
    set.set('SPEECH_ANALYSIS', input.speechAnalysis);
    set.set('EMPLOYEE_RECOMMENDATIONS', input.employeeRecommendations);
    set.set('RECOMMENDATIONS', input.recommendations);
    // Проверка по регламенту: числа — в поля (по ним фильтруют и
    // считают), полный разбор нарушений — в таймлайн элемента.
    set.setBool('COMPLIANCE_DONE', input.complianceDone);
    set.setEnum('COMPLIANCE_SEVERITY', input.complianceSeverity);
    set.set('COMPLIANCE_VIOLATIONS', input.complianceViolations);
    set.set('SCRIPT_MISSED', input.scriptMissed);
    set.set('PRODUCT_FACT_ERRORS', input.productFactErrors);
    set.setShortText('COMPLIANCE_SUMMARY', input.complianceSummary);

    // — Разделы анализа (у неактуального раздела оценка и тексты null) —
    for (const section of input.sections ?? []) {
        nullable.section(section);
    }

    // — Транскрипт кусками —
    if (input.transcript) {
        const parts = splitTranscriptForSmart(input.transcript);
        parts.forEach((part, index) => {
            set.set(`TRANSCRIPT_${index + 1}`, part);
        });
        // Диагностика «транскрипт не заполнен»: видно, ушли ли куски
        // и под какими ключами (подозрение на молчаливый дроп длинных
        // значений string-полей на стороне Bitrix REST).
        logger.log(
            `Транскрипт ${input.transcript.length} симв → ${parts.length} частей, ` +
                `ключ первой: ${set.ufName('TRANSCRIPT_1')}`,
        );
    } else {
        logger.warn(
            `Транскрипт пуст в input (activity ${input.activityId}) — TRANSCRIPT_N не заполняются`,
        );
    }

    // — Служебные —
    set.set('AGENT_NAME', input.agentName);
    set.set('AGENT_VERSION', input.agentVersion);

    return set;
}
