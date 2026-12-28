import { Logger } from '@nestjs/common';
import { BitrixService, IBXContact } from '@/modules/bitrix';
import { readStrictBatch } from '../../../shared/batch/strict-batch';
import { CallEventContext } from '../../lib/call-event.context';
import {
    ContactFieldOption,
    contactMetric,
} from '../../lib/contact-metrics.util';
import { ServiceContactFieldCode } from '../../types/service-contact-field.enum';
import { ClientContact } from './month-report.type';

/** Типы контактов Битрикса по-русски, остальные — «Другое». */
const CONTACT_TYPES: Readonly<Record<string, string>> = {
    CLIENT: 'Клиенты',
    SUPPLIER: 'Поставщики',
    PARTNER: 'Партнеры',
};

const contactCmd = (id: number): string => `contact_${id}`;
const optionsCmd = (code: ServiceContactFieldCode): string => `options_${code}`;

const joined = (values: IBXContact['PHONE']): string =>
    (values ?? []).map(({ VALUE }) => VALUE).join(', ');

/** Читает карточки контактов компании со всеми телефонами и почтой. */
export class ClientContactReader {
    private readonly logger = new Logger(ClientContactReader.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly ctx: CallEventContext,
    ) {}

    async load(ids: readonly number[]): Promise<ClientContact[]> {
        if (!ids.length) return [];
        const codes = Object.values(ServiceContactFieldCode);
        ids.forEach(id => this.bitrix.batch.contact.get(contactCmd(id), id));
        codes.forEach(code =>
            this.bitrix.batch.contact.getFieldList(optionsCmd(code), {
                FIELD_NAME: this.fieldName(code),
            }),
        );
        const answers = await readStrictBatch(this.bitrix);
        const metric = (row: IBXContact, code: ServiceContactFieldCode) =>
            this.metric(row, code, answers.get(optionsCmd(code)));
        return ids.map(id => {
            const row = answers.get(contactCmd(id)) as IBXContact;
            return {
                id,
                name: row.NAME ?? '',
                assignedById: Number(row.ASSIGNED_BY_ID) || 0,
                position: row.POST ?? '',
                type: CONTACT_TYPES[row.TYPE_ID ?? ''] ?? 'Другое',
                phones: joined(row.PHONE),
                emails: joined(row.EMAIL),
                callsPerMonth: metric(
                    row,
                    ServiceContactFieldCode.ork_call_frequency,
                ),
                needDegree: metric(row, ServiceContactFieldCode.ork_needs),
            };
        });
    }

    private metric(
        row: IBXContact,
        code: ServiceContactFieldCode,
        fields: unknown,
    ): number {
        const [field] = fields as { LIST?: ContactFieldOption[] }[];
        const value = (row as Record<string, unknown>)[this.fieldName(code)];
        const metric = contactMetric(code, value, field?.LIST ?? []);
        if (metric === null) {
            this.logger.warn(
                `${this.ctx.domain}: у контакта ${row.ID} незнакомое значение поля ${code}, считаем нулём`,
            );
        }
        return metric ?? 0;
    }

    private fieldName(code: ServiceContactFieldCode): string {
        const { portal } = this.ctx;
        const field = portal.getContactField(code);
        // В базе портала поля может не быть, а в Битриксе оно стоит.
        return field
            ? portal.getFieldBitrixId(field)
            : `UF_CRM_${code.toUpperCase()}`;
    }
}
