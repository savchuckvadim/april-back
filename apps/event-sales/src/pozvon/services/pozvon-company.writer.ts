import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { getErrorDetails } from '@/shared';
import { pozvonTraceFields } from '../lib/pozvon-trace';

/**
 * Компания клиента после отправки или перезапуска: ответственный — бот,
 * плюс след прозвона (дата, счётчик). На портале права настроены так, что
 * менеджер видит клиента по компании, поэтому компания идёт за ботом
 * вместе со сделкой (решение владельца 21.12; для перезапуска — 22.12:
 * «сотрудника на всякий случай обновляем, но бот Манго»).
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон.
 */
export class PozvonCompanyWriter {
    private readonly logger = new Logger(PozvonCompanyWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {}

    /** true — компания записана (или писать было нечего). */
    async mark(
        companyId: number,
        botUserId: number,
        now: string,
    ): Promise<boolean> {
        if (!companyId) return true;
        try {
            const current = (await this.bitrix.company.get(
                companyId,
            )) as unknown as Record<string, unknown> | undefined;
            const fields = {
                ...(botUserId > 0 ? { ASSIGNED_BY_ID: String(botUserId) } : {}),
                ...pozvonTraceFields(
                    this.portal,
                    'company',
                    current ?? null,
                    now,
                ),
            };
            if (!Object.keys(fields).length) return true;
            await this.bitrix.company.update(companyId, fields as never);
            return true;
        } catch (error) {
            this.logger.warn(
                `[pozvon][компания] ${this.domain}: компания ${companyId} не обновлена ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain, companyId },
            );
            return false;
        }
    }
}
