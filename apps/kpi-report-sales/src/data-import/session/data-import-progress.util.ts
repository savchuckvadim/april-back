import type {
    BulkDuplicatePhase,
    BulkDuplicateProgress,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';

/**
 * Доля фазы в общем ходе: поиск — почти вся работа, дозапросы короткие.
 * Сумма — 100.
 */
const PHASE_SPAN: Record<BulkDuplicatePhase, { from: number; to: number }> = {
    search: { from: 0, to: 85 },
    split: { from: 85, to: 90 },
    enrich: { from: 90, to: 97 },
    companies: { from: 97, to: 99 },
};

/** Ход фазы → общий процент 0–99 (100 — только когда итог сохранён). */
export function dataImportPercent(progress: BulkDuplicateProgress): number {
    const span = PHASE_SPAN[progress.phase];
    const share = progress.total > 0 ? progress.done / progress.total : 1;
    const value = span.from + (span.to - span.from) * Math.min(1, share);
    return Math.max(0, Math.min(99, Math.floor(value)));
}
