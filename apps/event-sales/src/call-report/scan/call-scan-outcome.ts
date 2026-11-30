import type { CallMissingOwner } from '@lib/call-lib/call-report/call-catch-up';
import type { CallScanSkipReason } from './call-scan-owner.resolver';

/**
 * Что скан решил про звонок телефонии — для сверки (режим подсчёта): по
 * этому решению сверка пишет в список «звонков, которых у нас нет», почему
 * звонка нет и к чему привязано его дело.
 */
export type CallScanOutcome =
    /** Уже обработан или занят (строка у нас есть). */
    | { kind: 'busy' }
    /** Закончился слишком недавно — запрос к Битриксу не делался. */
    | { kind: 'tooFresh' }
    /** Дело звонка не найдено в Битриксе. */
    | { kind: 'activityMissing' }
    /** Пропущен при определении владельца дела (не сделка при выключенной настройке, нет записи). */
    | {
          kind: 'skipped';
          reason: CallScanSkipReason;
          ownerKind: CallMissingOwner;
      }
    /** Подходит под правила: при запуске будет взят. */
    | { kind: 'taken'; ownerKind: CallMissingOwner };

/** Решения скана по звонкам телефонии; ключ — CALL_ID. */
export type CallScanOutcomes = Map<string, CallScanOutcome>;
