import {
    AGENT_ANALYSIS_TYPE,
    AI_RECORD_SUPERSEDED_STATUS,
    CALL_CLASSIFY_TYPE,
    isSupersededRecord,
    type AiService,
} from '@lib/call-lib';

/**
 * Записи ais, которые после нового распознавания звонка теряют силу:
 * классификация и глубокий разбор по прежнему тексту. Новые запишет обычный
 * конвейер (классификация → разбор → карточка).
 */
export const RETRANSCRIBE_SUPERSEDED_TYPES: readonly string[] = [
    CALL_CLASSIFY_TYPE,
    AGENT_ANALYSIS_TYPE,
];

/**
 * Перевести действующие записи классификации и разбора строки в `superseded`
 * (старая нагрузка остаётся, читатели берут только активные). Зовётся ТОЛЬКО
 * после удачного нового распознавания: не удалось — старые записи не
 * трогаются. Возвращает, сколько записей переведено; сбой одной записи
 * пробрасывается — иначе новый разбор встал бы рядом со старым.
 */
export async function supersedeAnalysisRecords(
    ai: Pick<AiService, 'findByTranscriptionIds' | 'update'>,
    transcriptionId: string,
): Promise<number> {
    const records = await ai.findByTranscriptionIds([transcriptionId]);
    const active = records.filter(
        record =>
            RETRANSCRIBE_SUPERSEDED_TYPES.includes(record.type) &&
            !isSupersededRecord(record),
    );
    for (const record of active) {
        await ai.update(record.id, { status: AI_RECORD_SUPERSEDED_STATUS });
    }
    return active.length;
}
