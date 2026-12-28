import { BitrixService, IBXCompany, IBXDeal } from '@/modules/bitrix';
import {
    BatchFieldValue,
    toBatchFields,
} from '../../../shared/batch/batch-fields';
import {
    BatchCommand,
    sendIndependentBatch,
} from '../../../shared/batch/strict-batch';
import { CallEventContext } from '../../lib/call-event.context';
import {
    clientFieldName,
    ClientFields,
    ClientFieldsBuilder,
} from '../../lib/client-fields';
import { ServiceCompanyFieldCode } from '../../types/service-company-field.enum';
import { ClientState } from './client-state.reader';

const COMPANY_CMD = 'update_company';
const DEAL_CMD = 'update_deal';

/** Обновляет поля компании и сделки по итогам отчёта. */
export class ClientFieldsWriter {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly ctx: CallEventContext,
        private readonly state: ClientState,
    ) {}

    /**
     * Счётчики растут от значений в карточке, поэтому второй раз их считать
     * нельзя: повтор сначала ищет запись события в истории компании.
     *
     * @returns строки сводки.
     */
    async write(isRepeat: boolean): Promise<string[]> {
        const { company, tasks } = this.state;
        const builder = new ClientFieldsBuilder(this.ctx, company, tasks);
        if (isRepeat && builder.isApplied) {
            return [this.updatedLine(builder.factCount)];
        }

        const fields = builder.build();
        const { failures } = await sendIndependentBatch(
            this.bitrix,
            this.commands(toBatchFields(this.toBitrix(fields))),
        );
        const errorOf = (cmd: string) =>
            failures.find(failure => failure.cmd === cmd)?.text;

        const companyError = errorOf(COMPANY_CMD);
        if (companyError) throw new Error(`компания — ${companyError}`);
        const dealError = errorOf(DEAL_CMD);
        return [
            this.updatedLine(Number(fields.ork_communication_fact_count)),
            ...(dealError
                ? [`⚠️ ОШИБКА записи «сделка ${this.ctx.dealId}»: ${dealError}`]
                : []),
        ];
    }

    private commands(fields: Record<string, BatchFieldValue>): BatchCommand[] {
        const { companyId, dealId } = this.ctx;
        const { batch } = this.bitrix;
        return [
            {
                cmd: COMPANY_CMD,
                queue: () =>
                    batch.company.update(
                        COMPANY_CMD,
                        companyId,
                        fields as Partial<IBXCompany>,
                    ),
            },
            ...(dealId
                ? [
                      {
                          cmd: DEAL_CMD,
                          queue: () =>
                              batch.deal.update(
                                  DEAL_CMD,
                                  dealId,
                                  fields as Partial<IBXDeal>,
                              ),
                      },
                  ]
                : []),
        ];
    }

    private toBitrix(fields: ClientFields): Record<string, BatchFieldValue> {
        const result: Record<string, BatchFieldValue> = {};
        for (const [code, value] of Object.entries(fields)) {
            const name = clientFieldName(
                this.ctx.portal,
                code as ServiceCompanyFieldCode,
            );
            if (name) result[name] = value;
        }
        return result;
    }

    private updatedLine(factCount: number): string {
        return `🏢 компания ${this.ctx.companyId} обновлена (факт коммуникаций: ${factCount})`;
    }
}
