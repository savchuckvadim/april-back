import { BitrixService } from '@/modules/bitrix';
import { IBXListItemFields } from '@/modules/bitrix/domain/list-item/interface/bx-list-item.interface';
import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    BatchCommand,
    BatchCommandFailure,
} from '../shared/batch/strict-batch';
import { OrkFieldResolver } from './ork-field.resolver';
import {
    IOrkHistoryElementParams,
    OrkHistoryElementBuilder,
} from './ork-history-element.builder';

/** Длина названия элемента списка в базе Битрикса. */
const NAME_LIMIT = 255;

/** Код строки по ключу: вторую строку с тем же кодом Битрикс не примет. */
export const orkElementCode = (list: IPBXList, key: string): string =>
    `${list.group}_${list.type}_${key}`;

/** Отказ «строка с таким кодом уже есть»: запись дошла раньше. */
export const isRowAlreadyWritten = ({ code }: BatchCommandFailure): boolean =>
    code === 'ERROR_ELEMENT_ALREADY_EXISTS';

/**
 * Команды записи строк «ОРК История». Тексты экранируются здесь —
 * вызывающий передаёт их как есть.
 */
export class OrkHistoryRowWriter {
    private readonly builder: OrkHistoryElementBuilder;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly list: IPBXList,
    ) {
        this.builder = new OrkHistoryElementBuilder(new OrkFieldResolver(list));
    }

    /** Команда записи строки; `key` — ключ для кода строки. */
    add(
        cmd: string,
        key: string,
        params: IOrkHistoryElementParams,
    ): BatchCommand {
        const fields = this.builder.build({
            ...params,
            name: toBatchSafeText(params.name.slice(0, NAME_LIMIT)),
            comment:
                params.comment === undefined
                    ? undefined
                    : toBatchSafeText(params.comment),
        });
        return {
            cmd,
            queue: () =>
                this.bitrix.batch.listItem.add(cmd, {
                    IBLOCK_ID: String(this.list.bitrixId),
                    ELEMENT_CODE: orkElementCode(this.list, key),
                    FIELDS: fields as unknown as IBXListItemFields,
                }),
        };
    }
}
