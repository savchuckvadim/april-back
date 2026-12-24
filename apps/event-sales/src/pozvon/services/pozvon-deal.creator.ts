import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { getErrorDetails } from '@/shared';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { PozvonFields, PozvonVerifiedWriter } from './pozvon-verified.writer';

/**
 * Создание новых основных пакетом с проверкой чтением.
 *
 * Отдельно от обновлений, потому что создание НЕ идемпотентно: повтор
 * одной и той же записи обновления безопасен, а лишнее создание — это
 * вторая основная у клиента. Поэтому правила повтора здесь строже (см.
 * {@link PozvonDealCreator.createDeals}).
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон.
 */
export class PozvonDealCreator {
    private readonly logger = new Logger(PozvonDealCreator.name);
    private readonly writer: PozvonVerifiedWriter;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly domain: string,
    ) {
        this.writer = new PozvonVerifiedWriter(bitrix, domain);
    }

    /**
     * Создать сделки пакетом. Возвращает по ключу команды id новой сделки
     * (0 — не создалась).
     *
     * Создание НЕ идемпотентно, поэтому повтор — только когда точно известно,
     * что сделки нет: id не выдан или выданного id нет при чтении (пакет
     * откатился). Чтение не удалось — повтора нет: лучше одна потерянная
     * сделка (её дошлёт подстраховка по метке), чем две у одного клиента.
     */
    async createDeals(
        commands: ReadonlyArray<{ key: string; fields: PozvonFields }>,
        label: string,
    ): Promise<Map<string, number>> {
        const created = new Map<string, number>();
        if (!commands.length) return created;
        const results = await this.sendCreates(commands);
        const issued = [...results.values()].filter(id => id > 0);
        const rows = await this.writer.read('deal', issued, []);
        let retried = 0;
        for (const command of commands) {
            const id = results.get(command.key) ?? 0;
            if (id > 0 && (rows === null || rows.has(id))) {
                created.set(command.key, id);
                continue;
            }
            retried++;
            created.set(
                command.key,
                await this.createOne(command.fields, label),
            );
        }
        this.logger.log(
            `[pozvon][пакет] ${this.domain} ${label}: новых сделок ${commands.length}, ` +
                `повтор по одной ${retried}` +
                (rows
                    ? ''
                    : '; проверка чтением не удалась — выданным id поверили'),
            { domain: this.domain },
        );
        return created;
    }

    /** Пакет созданий: ключ команды → выданный id. */
    private async sendCreates(
        commands: ReadonlyArray<{ key: string; fields: PozvonFields }>,
    ): Promise<Map<string, number>> {
        const buffer = new SalesBatchGroupBuffer(this.bitrix);
        const byCmd = new Map(
            commands.map(command => [`pozvon_new_${command.key}`, command.key]),
        );
        try {
            for (const command of commands) {
                buffer.queue(() =>
                    this.bitrix.batch.deal.set(
                        `pozvon_new_${command.key}`,
                        command.fields as Partial<IBXDeal>,
                    ),
                );
                await buffer.endGroup();
            }
            await buffer.flush();
        } catch (error) {
            this.logger.warn(
                `[pozvon][пакет] ${this.domain}: пакет новых сделок не отправлен ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain },
            );
        }
        const ids = new Map<string, number>();
        for (const result of buffer.getResults()) {
            for (const [cmd, value] of Object.entries(result.result ?? {})) {
                const key = byCmd.get(cmd);
                const id = Number(value);
                if (key !== undefined && Number.isFinite(id) && id > 0)
                    ids.set(key, id);
            }
        }
        return ids;
    }

    private async createOne(
        fields: PozvonFields,
        label: string,
    ): Promise<number> {
        try {
            const created = await this.bitrix.deal.set(
                fields as Partial<IBXDeal>,
            );
            const id = Number(
                (created as unknown as Record<string, unknown>)?.result ??
                    created ??
                    0,
            );
            return Number.isFinite(id) && id > 0 ? id : 0;
        } catch (error) {
            this.logger.warn(
                `[pozvon][пакет] ${this.domain} ${label}: сделка не создана ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain },
            );
            return 0;
        }
    }
}
