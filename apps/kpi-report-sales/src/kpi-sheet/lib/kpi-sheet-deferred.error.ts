/**
 * Запись сейчас делать нельзя, но задачу терять нельзя (ревью 21.12,
 * rows#3 и schedule#2): замок листа или портала занят другой записью,
 * хранилище держит перечитка «Пересчитать» или долгая загрузка. Джоба
 * ставится заново с задержкой (`KpiSheetDeferral`).
 */
export class KpiSheetDeferredError extends Error {
    constructor(readonly reason: string) {
        super(reason);
        this.name = 'KpiSheetDeferredError';
    }
}
