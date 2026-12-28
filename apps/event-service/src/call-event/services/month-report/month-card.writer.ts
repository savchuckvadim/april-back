import { BitrixService, IBXItem } from '@/modules/bitrix';
import { PbxServiceMonthFieldCode } from '@lib/portal-lib/pbx';
import { IPSmart } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    BatchFieldValue,
    toBatchFields,
} from '../../../shared/batch/batch-fields';
import {
    BatchCommand,
    sendIndependentBatch,
} from '../../../shared/batch/strict-batch';
import { CARD_TITLE } from './month-card.builder';
import { MonthCard, MonthCardValues } from './month-report.type';

/** Создаёт карточки месяца или обновляет те, что в этом месяце уже есть. */
export class MonthCardWriter {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly smart: IPSmart,
    ) {}

    /** Не записалась хоть одна карточка — исключение: повтор безопасен. */
    async write(
        cards: readonly MonthCard[],
        existing: readonly IBXItem[],
    ): Promise<void> {
        const { failures } = await sendIndependentBatch(
            this.bitrix,
            cards.map(card => this.command(card, this.find(card, existing))),
        );
        if (failures.length) {
            const reasons = new Set(failures.map(({ text }) => text));
            throw new Error(
                `карточки месяца, ${failures.length} из ${cards.length} — ${[...reasons].join('; ')}`,
            );
        }
    }

    private command(card: MonthCard, id: IBXItem['id']): BatchCommand {
        const { contactId } = card;
        const cmd = contactId ? `card_contact_${contactId}` : 'card_company';
        const { entityTypeId } = this.smart;
        const fields = toBatchFields({
            title: card.title,
            ...(card.assignedById && { assignedById: card.assignedById }),
            ...(contactId && { contactId }),
            ...this.toBitrix(card.values),
        });
        return {
            cmd,
            queue: () =>
                id
                    ? this.bitrix.batch.item.update(
                          cmd,
                          id,
                          entityTypeId,
                          fields,
                      )
                    : this.bitrix.batch.item.add(
                          cmd,
                          String(entityTypeId),
                          fields,
                      ),
        };
    }

    /**
     * Карточку контакта узнаём по самому контакту, а не по имени: два тёзки
     * в одной компании раньше писались в одну карточку.
     */
    private find(
        { contactId }: MonthCard,
        existing: readonly IBXItem[],
    ): IBXItem['id'] {
        const prefix = contactId ? CARD_TITLE.contact : CARD_TITLE.company;
        return existing.find(
            item =>
                item.title?.startsWith(prefix) &&
                (!contactId || this.contactIds(item).includes(contactId)),
        )?.id;
    }

    private contactIds(item: IBXItem): number[] {
        const field = this.portal.getSmartFieldByCode(
            this.smart,
            PbxServiceMonthFieldCode.crm_contact,
        );
        const value: unknown = field && item[field.bitrixId];
        return [value]
            .flat()
            .map(link => Number(String(link).replace(/^C_/, '')));
    }

    private toBitrix(values: MonthCardValues): Record<string, BatchFieldValue> {
        const fields: Record<string, BatchFieldValue> = {};
        for (const [code, value] of Object.entries(values)) {
            const field = this.portal.getSmartFieldByCode(this.smart, code);
            if (field?.bitrixId) fields[field.bitrixId] = value;
        }
        return fields;
    }
}
