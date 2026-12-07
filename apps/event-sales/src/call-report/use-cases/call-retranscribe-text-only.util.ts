import {
    CONVERSATION_RECORD_TYPE,
    pickActiveAnalysis,
    readConversationRecordResult,
    type AiEntityDto,
    type AiService,
} from '@lib/call-lib';
import { withTranscriptReplacedMark } from '@lib/sales-ai-analytics';
import { withoutFocusPasses } from '../services/call-focus-stored.util';
import type { CallReportJobPayload } from './call-report-pipeline.use-case';
import { supersedeAnalysisRecords } from './call-retranscribe-supersede.util';

/**
 * Повторное распознавание «только расшифровка» (07.12.2026): после удачи
 * классификация и разбор остаются действующими, на действующую запись
 * разбора ставится метка «расшифровка заменена», нового разбора и записей в
 * Битрикс нет — разбор обновляет переразбор по списку. Без DI и `new Date()`.
 */

type AiRecords = Pick<AiService, 'findByTranscriptionIds' | 'update'>;

/** Журнал вызывающего: предупреждение о несостоявшейся метке. */
type WarnLogger = { warn(message: string): void };

/** Режим «только расшифровка»: флаг действует лишь у повторного распознавания. */
export function isTextOnlyRetranscribe(
    payload: Pick<CallReportJobPayload, 'retranscribe' | 'textOnly'>,
): boolean {
    return payload.retranscribe === true && payload.textOnly === true;
}

/** Строка журнала очереди вместо постановки разбора в режиме «только расшифровка». */
export function textOnlyRetranscribeNote(transcriptionId: string): string {
    return (
        `Строка ${transcriptionId}: расшифровка заменена, разбор не ` +
        'запускался — обновите переразбором по списку'
    );
}

/**
 * Действующая запись разбора, на которую ставится метка: своя строки; у
 * записи-части разговора из нескольких записей своего разбора нет — тогда
 * разбор главной записи по пометке части (`conversation-record`). Ничего
 * не нашлось — null.
 */
export async function replacedTranscriptTarget(
    ai: Pick<AiService, 'findByTranscriptionIds'>,
    transcriptionId: string,
): Promise<AiEntityDto | null> {
    const own = await ai.findByTranscriptionIds([transcriptionId]);
    const active = pickActiveAnalysis(own);
    if (active !== null) return active;
    const marker = pickActiveAnalysis(own, CONVERSATION_RECORD_TYPE);
    const part = readConversationRecordResult(marker?.user_result);
    if (part === null || String(part.mainTranscriptionId) === transcriptionId) {
        return null;
    }
    return pickActiveAnalysis(
        await ai.findByTranscriptionIds([String(part.mainTranscriptionId)]),
    );
}

/**
 * Метка «расшифровка заменена» на действующей записи разбора (остальной
 * `user_result` не меняется). Сохранённые проходы неполного разбора
 * убираются: они получены по прежнему тексту, и догон неполных разборов
 * иначе смешал бы их с проходами по новому. Записи нет — ничего. Сбой не
 * бросается: распознавание уже сохранено, в журнал — предупреждение.
 * Возвращает id помеченной записи или null.
 */
export async function markTranscriptReplaced(
    ai: AiRecords,
    transcriptionId: string,
    now: Date,
    logger: WarnLogger,
): Promise<string | null> {
    try {
        const target = await replacedTranscriptTarget(ai, transcriptionId);
        if (target === null) return null;
        await ai.update(target.id, {
            user_result: withTranscriptReplacedMark(
                withoutFocusPasses(target.user_result),
                now,
            ),
        });
        return target.id;
    } catch (error) {
        logger.warn(
            `Строка ${transcriptionId}: метка «расшифровка заменена» не ` +
                `поставлена (${(error as Error).message}) — добавьте звонок ` +
                'в переразбор по списку вручную',
        );
        return null;
    }
}

/**
 * Записи разбора после удачного повторного распознавания: обычный режим —
 * классификация и разбор получают `superseded` (сбой пробрасывается),
 * «только расшифровка» — метка на действующий разбор.
 */
export async function settleRetranscribedAnalysis(
    ai: AiRecords,
    transcriptionId: string,
    options: { textOnly: boolean; now: Date; logger: WarnLogger },
): Promise<void> {
    if (options.textOnly) {
        await markTranscriptReplaced(
            ai,
            transcriptionId,
            options.now,
            options.logger,
        );
        return;
    }
    await supersedeAnalysisRecords(ai, transcriptionId);
}
