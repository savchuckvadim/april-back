import { BitrixBaseApi } from 'src/modules/bitrix/core/base/bitrix-base-api';
import {
    EBxMethod,
    EBxNamespace,
} from '../../core/domain/consts/bitrix-api.enum';
import { EBXEntity } from '../../core/domain/consts/bitrix-entities.enum';
import { TBXResponse } from '../../core';
import { IBitrixResponse } from '../../core/interface/bitrix-api-http.intterface';
import {
    BXActivityRequestFields,
    IBXActivity,
    IBXActivityBinding,
} from './interfaces/bx-activity.interface';

export class BxActivityRepository {
    constructor(private readonly bitrixService: BitrixBaseApi) {}

    /**
     * `crm.activity.binding.add` — привязывает СУЩЕСТВУЮЩУЮ активность к ещё
     * одной сущности CRM (elementId — id элемента, entityTypeId — тип, для
     * смартов их entityTypeId). Оригинальная запись активности (звонок с
     * плеером, письмо и т.п.) появляется в таймлайне целевой сущности в
     * родном виде — «копирование» таймлайн-записи без дублирования файла.
     */
    async addBinding(
        activityId: number | string,
        entityTypeId: number,
        entityId: number | string,
    ): Promise<unknown> {
        // Параметры ПЛОСКИЕ, без обёртки fields — с fields Bitrix отвечает
        // «Could not find value for parameter {activityId}» (боевой лог
        // 2026-07-27).
        return this.bitrixService.call('crm.activity.binding.add', {
            activityId: Number(activityId),
            entityTypeId,
            entityId: Number(entityId),
        });
    }

    /**
     * `crm.activity.binding.list` — все связи дела с элементами CRM (одним
     * ответом, без страниц). У звонка из карточки контакта это контакт и
     * компания, у звонка из сделки — сделка. Параметр плоский, как у add.
     * Нет связей или ответ без result — пустой список.
     */
    async bindingList(
        activityId: number | string,
    ): Promise<IBXActivityBinding[]> {
        const response = (await this.bitrixService.call(
            'crm.activity.binding.list',
            { activityId: Number(activityId) },
        )) as { result?: IBXActivityBinding[] } | null;
        return Array.isArray(response?.result) ? response.result : [];
    }

    /** `crm.activity.binding.delete` — снимает привязку активности с сущности. */
    async deleteBinding(
        activityId: number | string,
        entityTypeId: number,
        entityId: number | string,
    ): Promise<unknown> {
        return this.bitrixService.call('crm.activity.binding.delete', {
            activityId: Number(activityId),
            entityTypeId,
            entityId: Number(entityId),
        });
    }

    /**
     * Batch-вариант binding.add — для переносов десятков дел (merge/transfer).
     * Сырой addCmdBatch, зеркально боевому `call` выше: параметры ПЛОСКИЕ,
     * с обёрткой fields Bitrix отвечает «Could not find value for parameter».
     */
    addBindingBtch(
        cmdCode: string,
        activityId: number | string,
        entityTypeId: number,
        entityId: number | string,
    ) {
        return this.bitrixService.addCmdBatch(
            cmdCode,
            'crm.activity.binding.add',
            {
                activityId: Number(activityId),
                entityTypeId,
                entityId: Number(entityId),
            },
        );
    }

    /** Batch-вариант binding.delete. */
    deleteBindingBtch(
        cmdCode: string,
        activityId: number | string,
        entityTypeId: number,
        entityId: number | string,
    ) {
        return this.bitrixService.addCmdBatch(
            cmdCode,
            'crm.activity.binding.delete',
            {
                activityId: Number(activityId),
                entityTypeId,
                entityId: Number(entityId),
            },
        );
    }

    async get(id: number) {
        return this.bitrixService.callType(
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.GET,
            { id },
        );
    }

    getBtch(cmdCode: string, activityId: number | string) {
        return this.bitrixService.addCmdBatchType(
            cmdCode,
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.GET,
            { id: activityId },
        );
    }

    async getList(
        filter: Partial<BXActivityRequestFields>,
        select?: string[],
    ): Promise<
        IBitrixResponse<
            TBXResponse<EBxNamespace.CRM, EBXEntity.ACTIVITY, EBxMethod.LIST>
        >
    > {
        return await this.bitrixService.callType(
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.LIST,
            // Общее число не нужно — без него Битрикс отвечает быстрее.
            { select, filter, start: -1 },
        );
    }

    getListBtch(
        cmdCode: string,
        filter: Partial<BXActivityRequestFields>,
        select?: string[],
    ) {
        return this.bitrixService.addCmdBatchType(
            cmdCode,
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.LIST,
            { select, filter, start: -1 },
        );
    }

    async getAll(
        filter: Partial<BXActivityRequestFields>,
        select?: string[],
        limit?: number,
    ): Promise<{
        activities: IBXActivity[];
        total: number;
    }> {
        let condition = true;
        const results = [] as IBXActivity[];
        let lastId = undefined as undefined | number | string;
        while (condition) {
            const result = await this.bitrixService.callType(
                EBxNamespace.CRM,
                EBXEntity.ACTIVITY,
                EBxMethod.LIST,
                {
                    select,
                    filter: {
                        ...filter,
                        '>ID': lastId,
                    },
                    order: { ID: 'ASC' },
                    start: -1,
                },
            );
            if (result && result.result) {
                result.result.map(t => {
                    lastId = Number(t.ID);
                    results.push(t);
                });
            }

            if (
                result.result.length < 50 ||
                (limit && results.length >= limit)
            ) {
                condition = false;
            }
            // Своей паузы нет: темп держит ограничитель запросов. Пауза в
            // секунду после КАЖДОЙ страницы (и после последней тоже) только
            // удлиняла чтение записей звонков.
        }
        return {
            activities: results,
            total: results.length,
        };
    }
    async getAllFresh(
        filter: Partial<BXActivityRequestFields>,
        select?: string[],
        limit?: number,
    ): Promise<{
        activities: IBXActivity[];
        total: number;
    }> {
        let condition = true;
        const results = [] as IBXActivity[];
        let lastId = undefined as undefined | number | string;
        while (condition) {
            const filterWithId =
                lastId !== undefined ? { ...filter, '<ID': lastId } : filter;

            const result = await this.bitrixService.callType(
                EBxNamespace.CRM,
                EBXEntity.ACTIVITY,
                EBxMethod.LIST,
                {
                    select,
                    filter: filterWithId,
                    order: { ID: 'DESC' },
                    start: -1,
                },
            );
            if (result && result.result && result.result.length > 0) {
                result.result.map(t => {
                    lastId = Number(t.ID);
                    results.push(t);
                });
            }

            // Останавливаем цикл если:
            // 1. Нет результата или пустой массив (больше нет записей)
            // 2. Вернулось меньше 50 записей (это последняя страница)
            // 3. Достигли указанного лимита
            if (
                !result ||
                !result.result ||
                result.result.length === 0 ||
                result.result.length < 50 ||
                (limit && results.length >= limit)
            ) {
                condition = false;
            }
            // Своей паузы нет: темп держит ограничитель запросов. Пауза в
            // секунду после КАЖДОЙ страницы (и после последней тоже) только
            // удлиняла чтение записей звонков.
        }
        return {
            activities: results,
            total: results.length,
        };
    }

    async delete(activityId: number | string) {
        return this.bitrixService.callType(
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.DELETE,
            { id: activityId },
        );
    }

    deleteBtch(cmdCode: string, activityId: number | string) {
        return this.bitrixService.addCmdBatchType(
            cmdCode,
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.DELETE,
            { id: activityId },
        );
    }
    //     field_n — название поля, по которому будет отфильтрована выборка элементов
    // value_n — значение фильтра
    // К ключам field_n можно добавить префикс, уточняющий работу фильтра.
    // Возможные значения префикса:

    // >= — больше либо равно
    // > — больше
    // <= — меньше либо равно
    // < — меньше
    // @ — IN, в качестве значения передается массив
    // !@ — NOT IN, в качестве значения передается массив
    // % — LIKE, поиск по подстроке. Символ % в значении фильтра передавать не нужно. Поиск ищет подстроку в любой позиции строки
    // =% — LIKE, поиск по подстроке. Символ % нужно передавать в значении. Примеры:
    // "мол%" — ищет значения, начинающиеся с «мол»
    // "%мол" — ищет значения, заканчивающиеся на «мол»
    // "%мол%" — ищет значения, где «мол» может быть в любой позиции
    // %= — LIKE (аналогично =%)
    // = — равно, точное совпадение (используется по умолчанию)
    // != — не равно
    // ! — не равно
    // Фильтр LIKE не работает с полями типа crm_status, crm_contact, crm_company (тип сделки TYPE_ID, стадия STAGE_ID и так далее).

    // Список до

    // async setDeal(data: { [key: string]: any }) {
    //     return this.bitrixService.callType(
    //         EBxNamespace.CRM,
    //         EBXEntity.DEAL,
    //         EBxMethod.ADD,
    //         { fields: data }
    //     );
    // }

    async create(data: Partial<IBXActivity>) {
        return this.bitrixService.callType(
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.ADD,
            { fields: data },
        );
    }
    createBtch(cmdCode: string, data: Partial<IBXActivity>) {
        return this.bitrixService.addCmdBatchType(
            cmdCode,
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.ADD,
            { fields: data },
        );
    }
    async update(id: number | string, data: Partial<IBXActivity>) {
        return this.bitrixService.callType(
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.UPDATE,
            { id, fields: data },
        );
    }

    updateBtch(
        cmdCode: string,
        id: number | string,
        data: Partial<IBXActivity>,
    ) {
        return this.bitrixService.addCmdBatchType(
            cmdCode,
            EBxNamespace.CRM,
            EBXEntity.ACTIVITY,
            EBxMethod.UPDATE,
            { id, fields: data },
        );
    }
}
