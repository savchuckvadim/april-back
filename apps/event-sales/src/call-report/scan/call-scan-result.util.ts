import { emptyDurationBreakdown } from '@lib/call-lib/call-report/call-catch-up';
import type { CallScanSkipReason } from './call-scan-owner.resolver';
import type { CallReportScanResult } from './call-scan.types';

/** Пустой итог скана: все счётчики нулевые, выборка — как её отдал Битрикс. */
export function newScanResult(
    domain: string,
    found: number,
    sample: { truncated: boolean; totalByFilter: number | null },
): CallReportScanResult {
    return {
        domain,
        found,
        alreadyProcessed: 0,
        skippedNonDeal: 0,
        skippedNoAudio: 0,
        skippedNotSales: 0,
        skippedTooFresh: 0,
        takenByClientCard: 0,
        resolvedDeal: 0,
        willTake: 0,
        willTakeByDuration: emptyDurationBreakdown(),
        enqueued: 0,
        truncated: sample.truncated,
        totalByFilter: sample.totalByFilter,
    };
}

/** Записать пропуск звонка при определении владельца в нужный счётчик. */
export function countOwnerSkip(
    result: CallReportScanResult,
    reason: CallScanSkipReason,
): void {
    switch (reason) {
        case 'nonDeal':
            result.skippedNonDeal++;
            return;
        case 'noAudio':
            result.skippedNoAudio++;
            return;
    }
}

/**
 * Строка журнала скана. Новые счётчики печатаются, только когда они не
 * нулевые, — при выключенных настройках строка прежняя.
 */
export function formatScanSummary(
    result: CallReportScanResult,
    notEnqueued: number,
    dryRun: boolean,
): string {
    const extras: [string, number | undefined][] = [
        ['вне списка сотрудников', result.skippedNotDemo],
        ['взято звонков не из сделки и не из лида', result.takenByClientCard],
        ['из них со сделкой', result.resolvedDeal],
        ['слишком свежих', result.skippedTooFresh],
        [dryRun ? '' : 'не влезло в лимит прохода', notEnqueued],
    ];
    return (
        `${dryRun ? 'Подсчёт скана' : 'Скан'} ${result.domain}: найдено ${result.found}, ` +
        `${dryRun ? `возьмётся ${result.willTake}` : `в очередь ${result.enqueued}`}, ` +
        `уже обработано ${result.alreadyProcessed}, не сделки ${result.skippedNonDeal}, ` +
        `без аудио ${result.skippedNoAudio}, не менеджеры ОП ${result.skippedNotSales}` +
        extras
            .filter(([label, count]) => label && count)
            .map(([label, count]) => `, ${label} ${count}`)
            .join('')
    );
}
