import {
    CALL_REPORT_SECTIONS,
    CHECKPOINT_DISPUTE_REASONS,
    CHECKPOINT_DISPUTED_DEPENDENCY_TITLE as DISPUTED_DEPENDENCY_TITLE,
    CHECKPOINT_ERROR_STATUS_TITLES,
    CHECKPOINT_STATUS_TITLES,
    CHECKPOINT_UNCHECKED_TITLE as UNCHECKED_STATUS_TITLE,
    CHECKPOINT_UNSTABLE_TITLE as UNSTABLE_STATUS_TITLE,
    disputedTitleOf,
    type CheckpointDisputeReason,
} from '@lib/call-lib';
import type {
    AnalysisPreviewTextCheckpoint,
    AnalysisPreviewTextDealProgress,
    AnalysisPreviewTextMethodology,
    AnalysisPreviewTextNextStep,
    AnalysisPreviewTextObjection,
    AnalysisPreviewTextSection,
    AnalysisPreviewTextSet,
    AnalysisPreviewTexts,
} from '@lib/call-lib/call-report/analysis-preview';
import {
    CALL_REPORT_COACHING_ITEMS,
    CALL_REPORT_NEXT_STEP_KIND_ITEMS,
    CALL_REPORT_OBJECTION_OUTCOME_TITLES,
    CALL_REPORT_OBJECTION_REACTION_TITLES,
    CALL_REPORT_OUTCOME_ITEMS,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';

/**
 * Тексты разбора для результата проверки: чтобы сравнить два разбора одного
 * звонка с текстами рядом. Читает разбор как произвольный JSON (запись ais
 * хранит его как есть): поле не того типа считается отсутствующим,
 * исключений наружу нет, пустые части опускаются. Коды заменяются русскими
 * подписями из существующих справочников; код без подписи не показывается.
 * Чистые функции.
 */

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Непустой текст как есть; иное — undefined. */
const textOf = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** Список непустых текстов; ни одного — undefined. */
function textsOf(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const items = value.filter(
        (item): item is string => textOf(item) !== undefined,
    );

    return items.length > 0 ? items : undefined;
}

/** Убирает поля без значения: пустая часть не попадает в результат. */
function compact<T extends object>(value: T): T {
    return Object.fromEntries(
        Object.entries(value).filter(([, item]) => item !== undefined),
    ) as T;
}

const isEmpty = (value: object): boolean => Object.keys(value).length === 0;

interface CodeTitle {
    CODE: string;
    VALUE: string;
}

/** Русская подпись кода из справочника; нет кода или подписи — undefined. */
function titleOf(
    items: readonly CodeTitle[],
    code: unknown,
): string | undefined {
    return typeof code === 'string'
        ? items.find(item => item.CODE === code)?.VALUE
        : undefined;
}

/** Русская подпись кода из словаря «код → подпись»; иначе undefined. */
function mapTitleOf(
    titles: Readonly<Record<string, string>>,
    code: unknown,
): string | undefined {
    return typeof code === 'string' &&
        Object.prototype.hasOwnProperty.call(titles, code)
        ? titles[code]
        : undefined;
}

function sectionTexts(value: unknown): AnalysisPreviewTextSection[] {
    if (!Array.isArray(value)) return [];

    return value.flatMap((item): AnalysisPreviewTextSection[] => {
        if (!isRecord(item)) return [];
        const title = CALL_REPORT_SECTIONS.find(
            section => section.code === item.section,
        )?.title;
        if (title === undefined) return [];
        const texts = compact({
            analysis: textOf(item.analysis),
            advice: textOf(item.advice),
            asWas: textOf(item.asWas),
            weaknesses: textOf(item.weaknesses),
            alternatives: textsOf(item.alternatives),
            quote: textOf(item.quote),
        });

        return isEmpty(texts) ? [] : [{ title, ...texts }];
    });
}

function objectionTexts(value: unknown): AnalysisPreviewTextObjection[] {
    if (!Array.isArray(value)) return [];

    return value.flatMap((item): AnalysisPreviewTextObjection[] => {
        if (!isRecord(item)) return [];
        const objection = textOf(item.objection);
        if (objection === undefined) return [];

        return [
            compact({
                objection,
                handled:
                    typeof item.handled === 'boolean'
                        ? item.handled
                        : undefined,
                handling: textOf(item.handling),
                reaction: mapTitleOf(
                    CALL_REPORT_OBJECTION_REACTION_TITLES,
                    item.reaction,
                ),
                quote: textOf(item.quote),
                outcome: mapTitleOf(
                    CALL_REPORT_OBJECTION_OUTCOME_TITLES,
                    item.outcome,
                ),
            }),
        ];
    });
}

function nextStepTexts(
    value: unknown,
): AnalysisPreviewTextNextStep | undefined {
    if (!isRecord(value) || typeof value.set !== 'boolean') return undefined;

    return compact({
        set: value.set,
        description: textOf(value.description),
        date: textOf(value.date),
        time: textOf(value.time),
        goal: textOf(value.goal),
        clientAction: textOf(value.clientAction),
        managerAction: textOf(value.managerAction),
        kind: titleOf(CALL_REPORT_NEXT_STEP_KIND_ITEMS, value.kind),
    });
}

/** Причины «спорно» пункта из разбора — только коды справочника. */
const disputeReasonsOf = (value: unknown): CheckpointDisputeReason[] =>
    Array.isArray(value)
        ? value.filter(
              (reason): reason is CheckpointDisputeReason =>
                  typeof reason === 'string' &&
                  (CHECKPOINT_DISPUTE_REASONS as readonly string[]).includes(
                      reason,
                  ),
          )
        : [];

/**
 * Статус пункта словами: не проверен, спорно, не оценён из-за спорного
 * пункта, у ошибки — по смыслу ошибки.
 */
function checkpointStatusText(
    item: Record<string, unknown>,
): string | undefined {
    // Не проверенный из-за сбоя группы — так и подписан (02.12.2026).
    if (item.unchecked === true) return UNCHECKED_STATUS_TITLE;
    // Ответы модели разошлись (голосование) — вердикта нет (04.12.2026).
    if (item.unstable === true) return UNSTABLE_STATUS_TITLE;
    // Спорный вердикт — «спорно: причина» (проверка вердиктов методики).
    if (item.disputed === true) {
        return disputedTitleOf(disputeReasonsOf(item.disputeReasons));
    }
    // Правило от спорного пункта — «не оценено», а не «не применимо».
    if (item.dependsOnDisputed === true) return DISPUTED_DEPENDENCY_TITLE;
    // У пункта-ошибки «выполнен» — «ошибка допущена» (01.12.2026).
    return mapTitleOf(
        item.kind === 'error'
            ? CHECKPOINT_ERROR_STATUS_TITLES
            : CHECKPOINT_STATUS_TITLES,
        item.status,
    );
}

function checkpointTexts(value: unknown): AnalysisPreviewTextCheckpoint[] {
    if (!Array.isArray(value)) return [];

    return value.flatMap((item): AnalysisPreviewTextCheckpoint[] => {
        if (!isRecord(item)) return [];
        const title = textOf(item.title);
        const status = checkpointStatusText(item);
        if (title === undefined || status === undefined) return [];

        return [compact({ title, status, comment: textOf(item.quote) })];
    });
}

function methodologyTexts(
    value: unknown,
): AnalysisPreviewTextMethodology | undefined {
    if (!isRecord(value)) return undefined;
    const checkpoints = checkpointTexts(value.checkpoints);

    return checkpoints.length > 0
        ? compact({ title: textOf(value.title), checkpoints })
        : undefined;
}

function dealProgressTexts(
    value: unknown,
): AnalysisPreviewTextDealProgress | undefined {
    if (!isRecord(value)) return undefined;
    const texts = compact({
        before: textOf(value.before),
        after: textOf(value.after),
        why: textOf(value.why),
        whyNotHigher: textOf(value.whyNotHigher),
    });
    if (isEmpty(texts)) return undefined;

    return {
        ...(typeof value.score === 'number' && Number.isFinite(value.score)
            ? { score: value.score }
            : {}),
        ...texts,
    };
}

/**
 * Тексты одного разбора. Разбор не объект или без единого читаемого текста —
 * пустой набор.
 */
export function readAnalysisTexts(analysis: unknown): AnalysisPreviewTextSet {
    if (!isRecord(analysis)) return {};
    const sections = sectionTexts(analysis.sections);
    const objections = objectionTexts(analysis.objections);

    return compact<AnalysisPreviewTextSet>({
        summary: textOf(analysis.summary),
        scoreExplanation: textOf(analysis.scoreExplanation),
        employeeRecommendations: textOf(analysis.employeeRecommendations),
        recommendations: textsOf(analysis.recommendations),
        speechAnalysis: textOf(analysis.speechAnalysis),
        hvostAnalysis: textOf(analysis.hvostAnalysis),
        fiveKAnalysis: textOf(analysis.fiveKAnalysis),
        reportComparison: textOf(analysis.reportComparison),
        refusalReason: textOf(analysis.refusalReason),
        coachingPriority: titleOf(
            CALL_REPORT_COACHING_ITEMS,
            analysis.coachingPriority,
        ),
        outcome: titleOf(CALL_REPORT_OUTCOME_ITEMS, analysis.outcome),
        nextStep: nextStepTexts(analysis.nextStep),
        sections: sections.length > 0 ? sections : undefined,
        objections: objections.length > 0 ? objections : undefined,
        methodology: methodologyTexts(analysis.methodology),
        dealProgress: dealProgressTexts(analysis.dealProgress),
    });
}

/**
 * Тексты проверочного разбора и действующего. Читаемых текстов нет ни там,
 * ни там — undefined (блока в результате не будет); у действующего разбора
 * текстов нет — поля `before` нет.
 */
export function buildAnalysisPreviewTexts(
    after: unknown,
    before: unknown,
): AnalysisPreviewTexts | undefined {
    const afterTexts = readAnalysisTexts(after);
    const beforeTexts = readAnalysisTexts(before);
    if (isEmpty(afterTexts) && isEmpty(beforeTexts)) return undefined;

    return {
        after: afterTexts,
        ...(isEmpty(beforeTexts) ? {} : { before: beforeTexts }),
    };
}
