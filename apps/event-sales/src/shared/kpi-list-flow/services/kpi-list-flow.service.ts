import { BitrixService } from '@/modules/bitrix';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { Logger } from '@nestjs/common';
import { IBatchGroupBuffer } from '../../batch/batch-group-buffer.interface';
import { KpiEventItemModel } from '../models/kpi-event-item.model';
import { KpiEventPayload } from '../type/kpi-event-payload.type';
import {
    collectSalesKpiLists,
    eventTypeItemInstalled,
    eventTypeItemMissingText,
    kpiListCrmFieldId,
    payloadForList,
} from '../lib/kpi-sales-lists';
import { KpiListElementLookup } from './kpi-list-element.lookup';

/**
 * Ссылка на batch-команду, создавшую строку KPI/History-списка.
 *
 * Зачем наружу: id созданной строки лежит в ОТВЕТЕ батча под этим cmd
 * (та же механика, что `$result[add_task]` → planTaskId), и post-flow
 * по нему достаёт реальный id — сайд-очереди (ЗПР/презентации) дописывают
 * в crm-поле строки ссылку на СВОЙ элемент смарта (решение владельца
 * 31.08: из строки отчёта/плана должен находиться элемент, и наоборот).
 */
export interface KpiRowCmdRef {
    /** Тип списка: сводка KPI или лента истории. */
    listType: string;
    /** IBLOCK_ID списка на портале — нужен сайд-очереди для update. */
    iblockId: number;
    /** bitrixId crm-поля строки (sales_kpi_crm) — куда дописывать ссылку. */
    crmFieldId: string | null;
    /** Ключ batch-команды `lists.element.add`. */
    cmd: string;
}

/** В какие списки пишет {@link KpiListFlowService.flow}. */
export const KPI_LIST_FLOW_SCOPE = {
    /** «ОП KPI» и «ОП История» — обычное событие. */
    both: 'both',
    /**
     * Только «ОП История»: в KPI такое событие засчитывается отдельной
     * дедуплицированной записью (документы конструктора — один раз на
     * сделку), а в ленте истории видно каждое.
     */
    history: 'history',
} as const;

export type KpiListFlowScope =
    (typeof KPI_LIST_FLOW_SCOPE)[keyof typeof KPI_LIST_FLOW_SCOPE];

/** Необязательные настройки {@link KpiListFlowService.flow}. */
export interface KpiListFlowOptions {
    /** В какие списки писать; по умолчанию — в оба. */
    scope?: KpiListFlowScope;
    /**
     * Строка не имеет смысла без типа события: если его варианта на списке
     * нет, строка пропускается с предупреждением, а не создаётся «без типа».
     */
    requireEventTypeItem?: boolean;
}

/**
 * Создаёт элементы в списках `sales_kpi` и `sales_history` для одного
 * KPI-события (план/отчёт/перенос/...).
 *
 * Бизнес-нюансы (event_type, перспективность, текст комментария) сюда не
 * протекают: сервис принимает уже подготовленный {@link KpiEventPayload}
 * и просто превращает его в команды Bitrix через
 * {@link KpiEventItemModel}.
 *
 * NOTE: класс намеренно НЕ `@Injectable`. Создаётся через `new` рядом с
 * `BitrixService`, чтобы избежать race condition c заинъекченным
 * `this.bitrix` (см. CLAUDE.md).
 */
export class KpiListFlowService {
    private readonly logger = new Logger(KpiListFlowService.name);
    private readonly lookup: KpiListElementLookup;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {
        this.lookup = new KpiListElementLookup(bitrix);
    }

    /**
     * Ставит в очередь `buffer` команды добавления элемента в KPI и
     * History списки портала. Если один из списков не настроен — он
     * пропускается; ошибки портала не валят весь батч.
     *
     * @param payload  логические значения события (см. {@link KpiEventPayload})
     * @param entityId  ID сущности-владельца — company/lead/deal (для
     *                  уникальности кода элемента; формат кода исторический,
     *                  менять нельзя — сломается идемпотентность элементов)
     * @param buffer  групповой batch-буфер (структурный контракт; подходит
     *                и ColdHookBatchGroupBuffer, и любой его аналог)
     * @param options  в какие списки писать и обязателен ли тип события;
     *                 по умолчанию — оба списка, тип не обязателен
     */
    flow(
        payload: KpiEventPayload,
        entityId: string | number,
        buffer: IBatchGroupBuffer,
        options: KpiListFlowOptions = {},
    ): KpiRowCmdRef[] {
        const scope = options.scope ?? KPI_LIST_FLOW_SCOPE.both;
        const lists = this.collectLists().filter(
            list =>
                scope === KPI_LIST_FLOW_SCOPE.both || list.type === 'history',
        );
        if (lists.length === 0) {
            this.logger.warn('Списки sales_kpi/sales_history не настроены');
            return [];
        }

        const uniqueSuffix = this.generateUniqueSuffix();
        const refs: KpiRowCmdRef[] = [];

        lists.forEach(list => {
            if (
                options.requireEventTypeItem &&
                !eventTypeItemInstalled(list, payload)
            ) {
                this.logger.warn(eventTypeItemMissingText(list, payload));
                return;
            }
            const model = new KpiEventItemModel(
                list,
                payloadForList(payload, list),
            );
            const fields = model.toFields();
            const cmdCode = `add_list_item_${list.type}_${entityId}_${uniqueSuffix}`;
            const elementCode = `${list.type}_${entityId}_${uniqueSuffix}`;

            buffer.queue(() =>
                this.bitrix.batch.listItem.add(cmdCode, {
                    IBLOCK_ID: String(list.bitrixId),
                    ELEMENT_CODE: elementCode,
                    FIELDS: fields,
                }),
            );
            refs.push({
                listType: String(list.type),
                iblockId: Number(list.bitrixId),
                crmFieldId: kpiListCrmFieldId(list),
                cmd: cmdCode,
            });
        });
        return refs;
    }

    /**
     * Дедуплицированная запись (финалы и уникальные события): код элемента
     * ДЕТЕРМИНИРОВАН — это `payload.dedup.key` КАК ЕСТЬ, без префикса типа
     * списка. Формат унаследован от легаси-PHP
     * (hook/app/Services/HookFlow/BitrixListFlowService.php:825-905):
     * элементы с такими кодами уже лежат на порталах, и наш код обязан
     * попадать в те же коды, иначе рядом с легаси-уникальными выросли бы
     * дубли. Kpi и history — разные инфоблоки, одинаковый код в обоих
     * допустим.
     *
     * По наличию кода решается судьба записи:
     *  - элемента нет → `lists.element.add` с этим кодом;
     *  - есть, mode `upsert` → `lists.element.update` (crm-привязки, даты,
     *    причина обновляются: одна продажа/один отказ на владельца);
     *  - есть, mode `insert-once` → пропуск (уникальное событие уже
     *    зафиксировано, исходная дата не переписывается). Легаси добивался
     *    того же отказом Битрикса создать дубль кода — мы просто не шлём.
     *
     * Существование проверяется ПРЯМЫМ `lists.element.get` (не батч):
     * event-report копит в batch-аккумуляторе команды с `$result[...]`
     * ссылками, и любой преждевременный flush их разорвал бы. Прямой вызов
     * аккумулятор не трогает.
     */
    async flowDedup(
        payload: KpiEventPayload,
        buffer: IBatchGroupBuffer,
    ): Promise<void> {
        const dedup = payload.dedup;
        if (!dedup) {
            // Контрактная ошибка вызывающего: без правила дедупликации
            // событие обязано идти через flow() с entityId владельца.
            this.logger.warn(
                `flowDedup вызван без payload.dedup («${payload.name}») — запись пропущена`,
            );
            return;
        }

        const lists = this.collectLists().filter(
            list => dedup.scope === 'both' || list.type === 'kpi',
        );
        if (lists.length === 0) {
            this.logger.warn('Списки sales_kpi/sales_history не настроены');
            return;
        }

        for (const list of lists) {
            /*
             * Уникальная запись обязана нести свой event_type: если item
             * (presentation_uniq / ev_success / …) ещё не установлен на
             * портале, элемент без типа — мусор, который отчёт не сможет
             * классифицировать. Мягкая деградация: warning + пропуск ЭТОЙ
             * записи, остальные не страдают.
             */
            if (
                dedup.requireEventTypeItem &&
                !eventTypeItemInstalled(list, payload)
            ) {
                this.logger.warn(eventTypeItemMissingText(list, payload));
                continue;
            }

            // Легаси-формат: код БЕЗ префикса типа списка — совместимость с
            // элементами, уже созданными PHP-хуком на порталах. Наличие —
            // прямым чтением по ELEMENT_CODE (см. KpiListElementLookup).
            const elementCode = dedup.key;
            const existingId = await this.lookup.findIdByCode(
                list,
                elementCode,
            );

            if (existingId && dedup.mode === 'insert-once') {
                this.logger.log(
                    `уникальная запись ${elementCode} уже существует (ID ${existingId}) — пропуск`,
                );
                continue;
            }

            const fields = new KpiEventItemModel(
                list,
                payloadForList(payload, list),
            ).toFields();
            // list.type в КОМАНДЕ (не в коде): команды батча должны быть
            // уникальны, а код элемента в kpi и history одинаков.
            if (existingId) {
                const cmdCode = `upd_list_item_${list.type}_${elementCode}`;
                buffer.queue(() =>
                    this.bitrix.batch.listItem.update(cmdCode, {
                        IBLOCK_ID: String(list.bitrixId),
                        ELEMENT_ID: existingId,
                        FIELDS: fields,
                    }),
                );
            } else {
                const cmdCode = `add_list_item_${list.type}_${elementCode}`;
                buffer.queue(() =>
                    this.bitrix.batch.listItem.add(cmdCode, {
                        IBLOCK_ID: String(list.bitrixId),
                        ELEMENT_CODE: elementCode,
                        FIELDS: fields,
                    }),
                );
            }
        }
    }

    private collectLists(): IPBXList[] {
        return collectSalesKpiLists(this.portal);
    }

    private generateUniqueSuffix(): string {
        return `${Date.now().toString(36)}_${Math.random()
            .toString(36)
            .slice(2, 10)}`;
    }
}
