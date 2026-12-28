/** Источник данных в сделке: «создана передачей из конструктора». */
const HANDOVER_ORIGINATOR = 'april-konstructor-handover';

/**
 * Метка операции в полях внешнего источника сделки. По ней повтор запроса
 * находит уже созданную сделку, даже если первый ответ Битрикса не дошёл: так
 * же помечены клиенты из лидов (`april-lead`) и загрузки (`april-import`).
 */
export const buildHandoverOrigin = (
    operationId: string,
): { ORIGINATOR_ID: string; ORIGIN_ID: string } => ({
    ORIGINATOR_ID: HANDOVER_ORIGINATOR,
    ORIGIN_ID: operationId,
});
