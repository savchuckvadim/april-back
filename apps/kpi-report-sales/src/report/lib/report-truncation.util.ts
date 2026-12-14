/**
 * Ячейки отчёта «сотрудник × колонка», посчитанные по неполной выборке
 * (предохранитель объёма «К исполнению» или подколонок сработал): отчёт
 * отдаёт их как есть, а сверка с хранилищем показателей по дням такие
 * ячейки не сравнивает. Ключ — `<userId>:<innerCode>`.
 */
export type ReportTruncatedCells = Set<string>;

/** Ключ ячейки «сотрудник × колонка». */
export const reportCellKey = (
    userId: string | number,
    innerCode: string,
): string => `${String(userId)}:${innerCode}`;
