import type { Logger } from '@nestjs/common';
import type { TranscriptSegment } from '@lib/call-lib';
import { placeCheckpointTimes } from '@lib/call-lib/call-report/methodology';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import type { AgentCheckpointResultDto } from '../dto/agent-analysis-request/agent-methodology.dto';

/**
 * Время пунктов методики при приёме разбора — по цитате в расшифровке, не со
 * слов модели (01.12.2026: модель путала секунды с метками [мм:сс] — [05:41]
 * → 5, [11:33] → 1133 при звонке на 725 секунд). Цитата нашлась — начало
 * первой и конец последней найденной реплики; не нашлась или цитаты нет —
 * времени нет. Пункты правил кода не меняются (@lib/call-lib
 * methodology-checkpoint-times).
 *
 * Сегменты — те же, что видела модель: у разговора из нескольких записей —
 * склеенные на общей оси (их приносит источник приёма). Итог — одной
 * строкой в журнал: видно, сколько цитат модель пересказала. Разбор без
 * пунктов модели не меняется. Чистая функция.
 */

/** Счётчики журнала по пунктам модели. */
function tallyLine(checkpoints: readonly AgentCheckpointResultDto[]): string {
    const model = checkpoints.filter(item => item.source === 'model');
    const quoted = model.filter(item => item.quote !== null);
    const found = quoted.filter(item => item.startSec !== null).length;
    return (
        `время по цитате ${found}, цитата не нашлась ${quoted.length - found}, ` +
        `без цитаты ${model.length - quoted.length}`
    );
}

/** Разбор с временем пунктов методики по цитатам. */
export function placeMethodologyTimes(
    transcriptionId: string,
    dto: AgentCallAnalysisDto,
    segments: readonly TranscriptSegment[] | null,
    logger: Logger,
): AgentCallAnalysisDto {
    const methodology = dto.methodology;
    if (
        !methodology ||
        !Array.isArray(methodology.checkpoints) ||
        !methodology.checkpoints.some(item => item.source === 'model')
    ) {
        return dto;
    }
    const checkpoints = placeCheckpointTimes(methodology.checkpoints, segments);
    logger.log(
        `Пункты методики (transcription ${transcriptionId}): ${tallyLine(checkpoints)}` +
            (segments && segments.length > 0
                ? ''
                : ' — расшифровка без времени'),
    );
    return { ...dto, methodology: { ...methodology, checkpoints } };
}
