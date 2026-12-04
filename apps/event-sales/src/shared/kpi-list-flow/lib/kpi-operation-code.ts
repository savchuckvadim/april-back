/**
 * Детерминированные коды строк KPI/истории от операции отчёта.
 *
 * Обычная строка отчёта (report, plan…) пишется со случайным суффиксом
 * кода, и по коду её не найти. Код от операции — `kpi_<сущность>_<op8>_
 * <сценарий>` (`history_…` для истории) — один и тот же при каждой записи
 * этого отчёта: «Дослать KPI» по второму нажатию находит уже записанную
 * строку прямым `lists.element.get` по ELEMENT_CODE и не задваивает её, а
 * Битрикс сам отклоняет второй элемент с тем же кодом. Тот же код нужен
 * проверке перед повтором упавшего отчёта.
 */

/** Первые 8 знаков id операции (UUID — первая группа) без разделителей. */
export const operationCodePart = (operationId: string): string =>
    operationId
        .replace(/[^a-z0-9]/gi, '')
        .slice(0, 8)
        .toLowerCase();

/** Код строки отчёта в списке: `{list}_{entity}_{op8}_{scenario}`. */
export const kpiOperationElementCode = (
    listType: string,
    entityId: string | number,
    operationId: string,
    scenario: string,
): string =>
    `${listType}_${entityId}_${operationCodePart(operationId)}_${scenario}`;
