import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { POZVON_FIELD_CODES, pozvonFieldKey } from '../lib/pozvon-trace';
import { PozvonTarget } from '../lib/pozvon-targets';
import {
    PozvonVerifiedWriter,
    PozvonWriteEntity,
} from './pozvon-verified.writer';

/**
 * Стирание метки «ОП Прозвон: поставлен в очередь» у целей, по которым
 * прозвон отработал: отправил, перезапустил или пропустил клиента.
 *
 * Стирается ровно на той сущности, из которой пришёл запуск (компания или
 * сделка): там её поставил БП. Цели, по которым запись упала, сюда не
 * попадают — их метка остаётся, и запуск дошлёт подстраховка. Пакетом с
 * проверкой чтением: неснятая метка значила бы лишнюю досылку.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон.
 */
export class PozvonMarkerWriter {
    private readonly logger = new Logger(PozvonMarkerWriter.name);
    private readonly writer: PozvonVerifiedWriter;

    constructor(
        bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {
        this.writer = new PozvonVerifiedWriter(bitrix, domain);
    }

    async clear(targets: readonly PozvonTarget[]): Promise<void> {
        if (!targets.length) return;
        const companyIds = targets
            .filter(target => Number(target.companyId ?? 0) > 0)
            .map(target => Number(target.companyId));
        const dealIds = targets
            .filter(target => !(Number(target.companyId ?? 0) > 0))
            .map(target => Number(target.dealId ?? 0))
            .filter(id => id > 0);
        await this.clearOn('company', companyIds);
        await this.clearOn('deal', dealIds);
    }

    private async clearOn(
        entity: PozvonWriteEntity,
        ids: readonly number[],
    ): Promise<void> {
        if (!ids.length) return;
        const key = pozvonFieldKey(
            this.portal,
            entity,
            POZVON_FIELD_CODES.queuedAt,
        );
        if (!key) {
            this.logger.log(
                `[pozvon][метка] ${this.domain}: поля «ОП Прозвон: поставлен в очередь» на ${entity} нет — стирать нечего`,
                { domain: this.domain },
            );
            return;
        }
        const result = await this.writer.update(
            entity,
            ids.map(id => ({ id, fields: { [key]: '' } })),
            { verify: [key], label: 'метки стёрты' },
        );
        if (result.failed.length) {
            // Метка осталась — подстраховка дошлёт запуск ещё раз: это
            // лишний перезапуск робота, но не потерянный клиент.
            this.logger.warn(
                `[pozvon][метка] ${this.domain}: метки ${entity} не стёрты — ${result.failed.join(', ')}`,
                { domain: this.domain },
            );
        }
    }
}
