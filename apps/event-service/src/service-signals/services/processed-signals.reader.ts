import { BitrixService } from '@/modules/bitrix';
import {
    EnumOrkEventAction,
    EnumOrkEventType,
    EnumOrkFieldCode,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { orkElementCode, OrkFieldResolver } from '../../ork-history';
import { signalNumber } from '../lib/service-signal.mapper';
import { ServiceSignal } from '../types/service-signal.type';

/** Запас к началу окна: время списка и задач может быть в разных поясах. */
const DAY_MS = 24 * 60 * 60_000;

const KEY_PREFIX = 'ss_create_';

/** Ключ строки «Создан»: в нём номер задачи, второй такой строки не будет. */
export const signalRowKey = (taskId: number | string): string =>
    `${KEY_PREFIX}${taskId}`;

/**
 * Какие сигналы уже записаны в «ОРК История». Наши строки узнаются по
 * коду, строки старого обработчика — по номеру сигнала в названии: код у
 * них случайный.
 */
export class ProcessedSignalsReader {
    private readonly resolver: OrkFieldResolver;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly list: IPBXList,
    ) {
        this.resolver = new OrkFieldResolver(list);
    }

    /** Проверка «сигнал уже записан» по строкам, созданным с начала окна. */
    async load(from: Date): Promise<(signal: ServiceSignal) => boolean> {
        const rows = await this.bitrix.listItem.all({
            IBLOCK_ID: String(this.list.bitrixId),
            filter: {
                ...this.exactly(
                    EnumOrkFieldCode.ork_event_type,
                    EnumOrkEventType.et_ork_signal,
                ),
                ...this.exactly(
                    EnumOrkFieldCode.ork_event_action,
                    EnumOrkEventAction.ea_ork_act_create,
                ),
                '>=DATE_CREATE': new Date(
                    from.getTime() - DAY_MS,
                ).toISOString(),
            },
            select: ['ID', 'CODE', 'NAME'],
        });

        const own = orkElementCode(this.list, KEY_PREFIX);
        const codes = new Set<string>();
        const numbers = new Set<string>();
        for (const { CODE: code, NAME: name } of rows) {
            if (code?.startsWith(own)) {
                codes.add(code);
                continue;
            }
            const number = signalNumber(name ?? '');
            if (number) numbers.add(number);
        }
        return signal =>
            codes.has(orkElementCode(this.list, signalRowKey(signal.taskId))) ||
            numbers.has(signal.number);
    }

    /** Точный отбор по варианту поля. */
    private exactly(
        field: EnumOrkFieldCode,
        item: string,
    ): Record<string, string | number> {
        const itemId = this.resolver.itemBitrixId(field, item);
        if (itemId === undefined) {
            throw new Error(
                `В списке «ОРК История» нет варианта ${item} — нужна доустановка полей`,
            );
        }
        return { [this.resolver.exactKey(field)]: itemId };
    }
}
