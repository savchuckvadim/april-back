import { Logger } from '@nestjs/common';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { XO_INTENT_FIELD_CODES } from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-xo-event.enum';
import { XoIntentModel } from '../../../lead-request/intake/xo-intent.model';
import { EnumColdCallEntityType } from '../../dto/cold.dto';
import { ColdTarget } from '../target/cold-target.types';

/**
 * Предупреждения окна о режиме «клиент в работе» — в Telegram, по одному на
 * окно и сущность. Все они про одно: режим задан, а прочитать его из
 * карточки не выйдет или вышло с оговоркой, и досылка подстраховкой пошла
 * бы по force (alfacentr: force=Y — забирать). Живёт одно окно.
 */
export class ColdBusyWarnings {
    private readonly logger = new Logger(ColdBusyWarnings.name);
    private readonly sent = new Set<string>();

    constructor(private readonly domain: string) {}

    /**
     * Режим задан в запросе, а поля «ОП ХО: клиент в работе» на портале
     * нет: из карточки режим не прочитать. Только сущности, с которых в этом
     * окне запускали: БП alfacentr идёт по компании, и отсутствие поля на
     * сделке его не касается.
     */
    missingField(
        PortalModel: PortalModel,
        targets: readonly ColdTarget[],
    ): void {
        const usesBusy = targets.some(
            target => target.hook.busy || String(target.hook.skipBusy) === 'Y',
        );
        if (!usesBusy) return;
        const entities = [
            ...new Set(
                targets.map(target =>
                    target.hook.entityType === EnumColdCallEntityType.COMPANY
                        ? ('company' as const)
                        : ('deal' as const),
                ),
            ),
        ];
        const missing = entities.filter(entity =>
            new XoIntentModel(PortalModel, entity)
                .missingIntentFields()
                .includes(XO_INTENT_FIELD_CODES.busyMode),
        );
        if (!missing.length) return;
        this.once(
            `busy-missing:${missing.join(',')}`,
            `поле «ОП ХО: клиент в работе» (op_xo_busy_mode) не установлено на ${missing.join(', ')}: ` +
                'режим из карточки не читается — подстраховка и реанимация дошлют обзвон по force. ' +
                'Установите поле кнопкой полей ХО.',
        );
    }

    /**
     * Оговорки резолвера по сигналам: поле прочитано по канонному имени (нет
     * в слепке портала — поставили руками, слепок не обновлён) или в поле
     * нераспознанное значение (прочитано как обход).
     */
    fromSignals(entity: 'company' | 'deal', signals: readonly string[]): void {
        const checks = [
            {
                match: 'по канону',
                key: `busy-canon:${entity}`,
                text:
                    `поле «ОП ХО: клиент в работе» (op_xo_busy_mode) есть на ${entity}, но его нет в слепке портала — ` +
                    'режим прочитан по канонному имени поля. Обновите поля портала в админке (синхронизация).',
            },
            {
                match: 'неизвестное значение',
                key: `busy-unknown:${entity}`,
                text:
                    `в поле «ОП ХО: клиент в работе» на ${entity} нераспознанное значение — прочитано как обход (skip). ` +
                    'Допустимые значения: take / skip / assign; проверьте БП.',
            },
        ];
        for (const check of checks) {
            if (signals.some(signal => signal.includes(check.match))) {
                this.once(check.key, check.text);
            }
        }
    }

    private once(key: string, text: string): void {
        if (this.sent.has(key)) return;
        this.sent.add(key);
        this.logger.warn(`[v2] ${text}`, {
            telegram: true,
            domain: this.domain,
        });
    }
}
