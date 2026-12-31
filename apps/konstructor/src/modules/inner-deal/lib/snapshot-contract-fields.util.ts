const asRecord = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

/**
 * Поля договора, которым на портале нет места в самом периоде: например, у
 * сервисного смарта нет полей «Период в подарок». Конструктор держит их в
 * слепке периода, `documents.contractFields`: код поля и строка, даты в виде
 * `2027-01-01`. Слепка нет, он старый или битый — пусто.
 */
export const readSnapshotContractFields = (
    rows: string | null | undefined,
): Record<string, string> => {
    if (!rows) return {};
    let snapshot: Record<string, unknown>;
    try {
        snapshot = asRecord(JSON.parse(rows));
    } catch {
        return {};
    }
    const fields = asRecord(asRecord(snapshot.documents).contractFields);
    return Object.fromEntries(
        Object.entries(fields).flatMap(([code, value]) => {
            const text = typeof value === 'string' ? value.trim() : '';
            return text ? [[code, text]] : [];
        }),
    );
};
