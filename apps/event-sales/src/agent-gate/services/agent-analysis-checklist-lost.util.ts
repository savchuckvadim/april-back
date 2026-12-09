import { Logger } from '@nestjs/common';
import { isChecklistLostRuleApplied } from '@lib/call-lib';
import { isConnectionLostReported } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    AgentCallAnalysisDto,
    AgentFiveKItemsDto,
    AgentHvostStepsDto,
} from '../dto/agent-analysis-request.dto';

/**
 * Правило портала «чек-листы при обрыве связи» (connection_lost) после
 * модели: при прерванном разговоре пункты «Хвоста» и 5К, не выполненные к
 * этому моменту, не оцениваются — «не оценивались», а не «не выполнены»
 * (менеджера за прерванный разговор не штрафуем; различать «не дошли» и «не
 * сделал» код не берётся). Модель может не послушаться блока в задании —
 * код страхует структурные поля:
 * - пункты `hvostSteps` / `fiveKItems` со значением «нет» (false) → null
 *   («не оценивалось»); выполненные (true) остаются;
 * - итоги `hvostDone` / `fiveKDone` → null («не оценён»), кроме итога «да»
 *   (все пункты выполнены до прерывания).
 * null уже означает «не оценивалось» у всех читателей: в новую карточку
 * поля HVOST_* / FIVE_K_* не пишутся, в существующей снимаются (как у
 * новой; без текста модели и ответов по пунктам — «Не оценивался» в поле
 * разбора), запись в ленте не показывается, сверка
 * презентаций видит «не определялось», недельный отчёт и доли «Хвост» /
 * «5К» в витрине такой звонок в знаменатель не берут. Страница звонка
 * показывает строку чек-листа нейтральной, со словами «не оценён» и
 * пунктами из текста разбора (ветка показа пунктов чек-листов). Свободный
 * текст чек-листа код не переписывает — за него отвечает блок задания.
 *
 * Применяется к разбору целиком или никак: блок правила был в задании
 * (метка правил разбора), окончательный тип — с чек-листами и разговор
 * прерван ДО РЕЗУЛЬТАТА (isChecklistLostRuleApplied → isCallCutShortBeforeResult,
 * версия правила 2, 09.12.2026): исход «связь прервалась» либо клиент
 * закончил разговор по своим обстоятельствам (признак `endedBy`) без
 * договорённости и без отказа. Сбой «связь прервалась» в списке сбоев при
 * достигнутом итоге правило не включает; успел менеджер при словах клиента
 * договориться — чек-листы оцениваются как обычно.
 */

type Checklist = AgentHvostStepsDto | AgentFiveKItemsDto;

/** Пункты чек-листа с «нет», переведённые в «не оценивалось»; ключи «нет». */
function withoutFailures<T extends Checklist>(
    checklist: T | null | undefined,
): { value: T | null | undefined; dropped: string[] } {
    if (!checklist) return { value: checklist, dropped: [] };
    const dropped = Object.entries(checklist)
        .filter(([, value]) => value === false)
        .map(([key]) => key);
    if (dropped.length === 0) return { value: checklist, dropped };
    const unknowns: Record<string, null> = Object.fromEntries(
        dropped.map(key => [key, null]),
    );
    return { value: { ...checklist, ...unknowns }, dropped };
}

/** Итог чек-листа: «да» остаётся, иначе — «не оценён». */
const totalOf = (done: boolean | null | undefined): boolean | null =>
    done === true ? true : null;

/** Причина для журнала: исход «связь прервалась» или клиент закончил разговор. */
const reasonOf = (dto: AgentCallAnalysisDto): string =>
    isConnectionLostReported(dto)
        ? 'исход «связь прервалась»'
        : 'клиент закончил разговор по своим обстоятельствам';

/**
 * Страховка правила «чек-листы при обрыве связи». Строка в журнал на
 * каждый чек-лист, который поменялся. Правило не применяется или разбор уже
 * такой — тот же объект.
 */
export function applyChecklistLostRule(
    where: string,
    dto: AgentCallAnalysisDto,
    rulesTag: string,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (!isChecklistLostRuleApplied(rulesTag, dto)) return dto;
    const hvost = withoutFailures(dto.hvostSteps);
    const fiveK = withoutFailures(dto.fiveKItems);
    const hvostDone = totalOf(dto.hvostDone);
    const fiveKDone = totalOf(dto.fiveKDone);
    const changed =
        hvost.dropped.length > 0 ||
        fiveK.dropped.length > 0 ||
        hvostDone !== (dto.hvostDone ?? null) ||
        fiveKDone !== (dto.fiveKDone ?? null);
    if (!changed) return dto;
    const note = `${reasonOf(dto)} — не дошли (${where})`;
    if (hvost.dropped.length > 0 || hvostDone !== (dto.hvostDone ?? null)) {
        logger.log(
            `Прерванный разговор (правило портала): «Хвост» не оценён, пункты ` +
                `${hvost.dropped.join(', ') || '—'} → «не оценивалось» — ${note}`,
        );
    }
    if (fiveK.dropped.length > 0 || fiveKDone !== (dto.fiveKDone ?? null)) {
        logger.log(
            `Прерванный разговор (правило портала): 5К не оценены, пункты ` +
                `${fiveK.dropped.join(', ') || '—'} → «не оценивалось» — ${note}`,
        );
    }
    return {
        ...dto,
        hvostSteps: hvost.value,
        fiveKItems: fiveK.value,
        hvostDone,
        fiveKDone,
    };
}
