/** Столько строк раздела показываем: сообщение Telegram режется на 4000 знаков. */
const LINES_LIMIT = 4;

/** Раздел сводки: «заголовок: число» и первые строки; пустой не выводится. */
export const summarySection = (
    header: string,
    lines: readonly string[],
): string[] => {
    if (!lines.length) return [];
    const rest = lines.length - LINES_LIMIT;
    return [
        '',
        `${header}: ${lines.length}`,
        ...lines.slice(0, LINES_LIMIT).map(line => `• ${line}`),
        ...(rest > 0 ? [`…и ещё ${rest}`] : []),
    ];
};
