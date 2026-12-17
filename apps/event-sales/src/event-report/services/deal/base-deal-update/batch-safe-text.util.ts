/**
 * Обратное к toBatchSafeText (`@lib/bitrix/consts/batch.consts`): значение,
 * подготовленное для batch-провода, → исходный текст.
 *
 * Нужно, чтобы мерить настоящий размер значения в строке сделки и резать
 * текст по символам, а не посреди `%0A`. Разбор одним проходом — точная
 * инверсия: литеральный `%0A` в тексте менеджера уехал как `%250A` и
 * вернётся как `%0A`.
 */
const BATCH_SAFE_SEQUENCES: Readonly<Record<string, string>> = {
    '%0A': '\n',
    '%23': '#',
    '%26': '&',
    '%2B': '+',
    '%25': '%',
};

export const fromBatchSafeText = (text: string): string =>
    text.replace(
        /%(0A|23|26|2B|25)/g,
        sequence => BATCH_SAFE_SEQUENCES[sequence] ?? sequence,
    );
