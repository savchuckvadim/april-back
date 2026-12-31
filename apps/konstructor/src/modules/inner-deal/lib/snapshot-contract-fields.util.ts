import {
    asSnapshotRecord,
    readSnapshotDocuments,
} from './snapshot-documents.util';

/**
 * Поля договора, которым на портале нет места в самом периоде: например, у
 * сервисного смарта нет полей «Период в подарок». Конструктор держит их в
 * слепке периода, `documents.contractFields`: код поля и строка, даты в виде
 * `2027-01-01`. Слепка нет, он старый или битый — пусто.
 */
export const readSnapshotContractFields = (
    rows: string | null | undefined,
): Record<string, string> => {
    const fields = asSnapshotRecord(readSnapshotDocuments(rows).contractFields);
    return Object.fromEntries(
        Object.entries(fields).flatMap(([code, value]) => {
            const text = typeof value === 'string' ? value.trim() : '';
            return text ? [[code, text]] : [];
        }),
    );
};
