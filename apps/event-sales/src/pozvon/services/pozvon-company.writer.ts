import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    POZVON_FIELD_CODES,
    pozvonFieldKey,
    pozvonTraceFields,
} from '../lib/pozvon-trace';
import { PozvonFields, PozvonVerifiedWriter } from './pozvon-verified.writer';

/**
 * Компании клиентов после отправки или перезапуска: ответственный — бот,
 * плюс след прозвона (дата, счётчик). На портале права настроены так, что
 * менеджер видит клиента по компании, поэтому компания идёт за ботом
 * вместе со сделкой (решение владельца 21.12; для перезапуска — 22.12:
 * «сотрудника на всякий случай обновляем, но бот Манго»).
 *
 * Пакетом с проверкой чтением: счётчик читается одним запросом на 50
 * компаний, пишется пакетом, проверяется по ответственному и счётчику.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон.
 */
export class PozvonCompanyWriter {
    private readonly logger = new Logger(PozvonCompanyWriter.name);
    private readonly writer: PozvonVerifiedWriter;

    constructor(
        bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {
        this.writer = new PozvonVerifiedWriter(bitrix, domain);
    }

    /** Возвращает компании, которые записать не удалось. */
    async markAll(
        companyIds: readonly number[],
        botUserId: number,
        now: string,
    ): Promise<number[]> {
        const ids = [...new Set(companyIds.filter(id => id > 0))];
        if (!ids.length) return [];
        const countKey = pozvonFieldKey(
            this.portal,
            'company',
            POZVON_FIELD_CODES.count,
        );
        const current = countKey
            ? await this.writer.read('company', ids, [countKey])
            : null;
        const commands = ids.map(id => ({
            id,
            fields: this.fieldsOf(id, current, countKey, botUserId, now),
        }));
        const result = await this.writer.update(
            'company',
            commands.filter(command => Object.keys(command.fields).length > 0),
            {
                verify: ['ASSIGNED_BY_ID', ...(countKey ? [countKey] : [])],
                label: 'компании на бота',
            },
        );
        if (result.failed.length) {
            this.logger.warn(
                `[pozvon][компания] ${this.domain}: компании не обновлены — ${result.failed.join(', ')}`,
                { domain: this.domain },
            );
        }
        return result.failed;
    }

    /**
     * Поля компании. Счётчик не прочитался — его не пишем: иначе он молча
     * сбросился бы в 1.
     */
    private fieldsOf(
        id: number,
        current: Map<number, Record<string, unknown>> | null,
        countKey: string | null,
        botUserId: number,
        now: string,
    ): PozvonFields {
        const fields: PozvonFields = {
            ...(botUserId > 0 ? { ASSIGNED_BY_ID: String(botUserId) } : {}),
            ...pozvonTraceFields(
                this.portal,
                'company',
                current?.get(id) ?? null,
                now,
            ),
        };
        if (countKey && current === null) delete fields[countKey];
        return fields;
    }
}
