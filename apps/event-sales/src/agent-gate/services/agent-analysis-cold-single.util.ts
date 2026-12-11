import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_COLD_SINGLE_CALL_TYPE,
    CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE,
    coldSingleCallTypeOf,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';

/**
 * Правило портала «один холодный звонок» (cold_single) у готового разбора:
 * на портале с правилом типа `call` нет — такой звонок считается холодным.
 * Свой конвейер сливает тип до задания (классификатор, задание разбора,
 * уточнение синтезом), а разбор, присланный извне, приходит с типом, который
 * назвал внешний агент, — здесь он приводится к типу портала.
 *
 * Правятся все поля разбора с кодом типа; сама замена — одна функция
 * `coldSingleCallTypeOf` (portal-lib). Чистая функция без DI.
 */

/** Поля разбора с кодом типа звонка: итоговый, уточнённый синтезом, тип задания. */
const CALL_TYPE_FIELDS = [
    'callType',
    'callTypeRefined',
    'taskCallType',
] as const satisfies readonly (keyof AgentCallAnalysisDto)[];

/**
 * Разбор с типом звонка по правилам портала `rules`. Строка в журнал — когда
 * тип заменён. Правило выключено или типа `call` в разборе нет — тот же
 * объект.
 */
export function applyColdSingleType(
    where: string,
    dto: AgentCallAnalysisDto,
    rules: readonly PortalAnalysisRuleCode[] | null | undefined,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    const merged = CALL_TYPE_FIELDS.filter(
        field => coldSingleCallTypeOf(dto[field], rules) !== dto[field],
    );
    if (merged.length === 0) return dto;
    logger.log(
        `Один холодный звонок (правило портала): тип ` +
            `«${CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE}» → ` +
            `«${CALL_REPORT_COLD_SINGLE_CALL_TYPE}» в полях ${merged.join(', ')} (${where})`,
    );
    return {
        ...dto,
        ...Object.fromEntries(
            merged.map(field => [field, CALL_REPORT_COLD_SINGLE_CALL_TYPE]),
        ),
    };
}
