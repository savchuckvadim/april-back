/** Источник данных в сделке: «создана конструктором». */
const KONSTRUCTOR_ORIGINATOR = 'april-konstructor';

/**
 * Метка попытки создания: ключ нажатия «Создать сделку» лежит в самой сделке.
 * По ней повтор находит созданную, даже если ответ Битрикса не дошёл.
 * Облегчённая передача помечает свои сделки так же, со своим источником
 * (`april-konstructor-handover`).
 */
export const buildDealOrigin = (
    requestKey: string,
): { ORIGINATOR_ID: string; ORIGIN_ID: string } => ({
    ORIGINATOR_ID: KONSTRUCTOR_ORIGINATOR,
    ORIGIN_ID: requestKey,
});
