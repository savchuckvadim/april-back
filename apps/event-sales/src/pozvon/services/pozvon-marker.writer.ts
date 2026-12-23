import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { getErrorDetails } from '@/shared';
import { POZVON_FIELD_CODES, pozvonFieldKey } from '../lib/pozvon-trace';
import { PozvonTarget, pozvonTargetKey } from '../lib/pozvon-targets';

/**
 * Стирание метки «ОП Прозвон: поставлен в очередь» у целей, по которым
 * прозвон отработал: отправил, перезапустил или пропустил клиента.
 *
 * Стирается ровно на той сущности, из которой пришёл запуск (компания или
 * сделка): там её поставил БП. Цели, по которым запись упала, сюда не
 * попадают — их метка остаётся, и запуск дошлёт подстраховка.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон.
 */
export class PozvonMarkerWriter {
    private readonly logger = new Logger(PozvonMarkerWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {}

    async clear(targets: readonly PozvonTarget[]): Promise<void> {
        if (!targets.length) return;
        const companyKey = pozvonFieldKey(
            this.portal,
            'company',
            POZVON_FIELD_CODES.queuedAt,
        );
        const dealKey = pozvonFieldKey(
            this.portal,
            'deal',
            POZVON_FIELD_CODES.queuedAt,
        );
        if (!companyKey && !dealKey) {
            this.logger.log(
                `[pozvon][метка] ${this.domain}: поля «ОП Прозвон: поставлен в очередь» нет на портале — стирать нечего`,
                { domain: this.domain },
            );
            return;
        }
        for (const target of targets) {
            const key = pozvonTargetKey(target);
            try {
                if (Number(target.companyId ?? 0) > 0) {
                    if (!companyKey) continue;
                    await this.bitrix.company.update(Number(target.companyId), {
                        [companyKey]: '',
                    } as never);
                } else {
                    if (!dealKey) continue;
                    await this.bitrix.deal.update(Number(target.dealId), {
                        [dealKey]: '',
                    } as never);
                }
                this.logger.log(
                    `[pozvon][метка] ${this.domain} ${key}: метка стёрта`,
                    {
                        domain: this.domain,
                    },
                );
            } catch (error) {
                // Метка осталась — подстраховка дошлёт запуск ещё раз: это
                // лишний перезапуск робота, но не потерянный клиент.
                this.logger.warn(
                    `[pozvon][метка] ${this.domain} ${key}: метка не стёрта ` +
                        `(${getErrorDetails(error).message})`,
                    { domain: this.domain },
                );
            }
        }
    }
}
