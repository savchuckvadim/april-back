import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { SalesBatchGroupBuffer as ColdHookBatchGroupBuffer } from '../../shared/batch';

/**
 * Основная работающего в режиме «клиент в работе → поставить работающему»
 * (`keepWork`): обновление только если есть что писать (строка истории,
 * стадия по настройке); иначе сделка не трогается вовсе. Новой основной в
 * этом режиме не бывает — он включается только при открытой основной.
 *
 * @returns id основной для ссылок ХО-сделки, задачи и KPI; null — основной нет.
 */
export const queueKeepWorkBase = (input: {
    bitrix: BitrixService;
    logger: Logger;
    buffer: ColdHookBatchGroupBuffer;
    baseDeal: IBXDeal | null;
    fields: Partial<IBXDeal>;
    /** Суффикс batch-ключей владельца — для лога. */
    key: string;
}): string | null => {
    const { bitrix, logger, buffer, baseDeal, fields, key } = input;
    if (!baseDeal) return null;
    if (!Object.keys(fields).length) {
        logger.log(
            `[deal] owner=${key}: основная #${baseDeal.ID} работающего не меняется (keepWork)`,
        );
        return String(baseDeal.ID);
    }
    const cmd = `update_base_deal_${baseDeal.ID}`;
    logger.log(
        `[deal][SEND] keepWork base deal.update owner=${key} cmdKey=${cmd} dealId=${baseDeal.ID} payload=${JSON.stringify(fields)}`,
    );
    buffer.queue(() =>
        bitrix.batch.deal.update(cmd, Number(baseDeal.ID), fields),
    );
    return String(baseDeal.ID);
};
