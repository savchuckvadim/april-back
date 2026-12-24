import { BitrixService } from '@/modules/bitrix';
import type { IBXListItemFields } from '@/modules/bitrix/domain/list-item/interface/bx-list-item.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { buildRecordFields, recordTagsKey } from '../lib/kpi-record-element';
import type { KpiRecordRow } from './kpi-record.reader';

/** Итог записи одной строки. */
export interface KpiRecordWriteResult {
    readonly row: KpiRecordRow;
    readonly tags: readonly string[];
    readonly written: boolean;
    /** Текст ошибки Битрикса; null — записано. */
    readonly error: string | null;
}

/**
 * Перезапись строки списка целиком с новыми признаками — прямым
 * `lists.element.update` (НЕ batch: транспорт batch не экранирует тексты,
 * а перезапись несёт NAME, комментарий и название события как есть).
 * Сбой не бросается — возвращается итогом строки.
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим BitrixService.
 */
export class KpiRecordWriter {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /** Есть ли поле «Признаки события» в списке строки. */
    hasTagsField(row: KpiRecordRow): boolean {
        return recordTagsKey(this.portal, row.list) !== null;
    }

    async write(
        row: KpiRecordRow,
        tags: readonly string[],
    ): Promise<KpiRecordWriteResult> {
        const tagsKey = recordTagsKey(this.portal, row.list);
        if (!tagsKey) {
            return { row, tags, written: false, error: 'нет поля признаков' };
        }
        try {
            await this.bitrix.listItem.update({
                IBLOCK_ID: String(row.list.bitrixId),
                ELEMENT_ID: row.facts.elementId,
                // Значения свойств — как их отдал Битрикс (в т. ч. не
                // строки): типу полей записи они не сужаются.
                FIELDS: buildRecordFields(
                    row.element,
                    tagsKey,
                    tags,
                ) as unknown as IBXListItemFields,
            });
            return { row, tags, written: true, error: null };
        } catch (error) {
            return {
                row,
                tags,
                written: false,
                error: (error as Error).message,
            };
        }
    }
}
