import { EnumSalesHookCode } from '../constants/sales-hook-code.enum';

/** Источник запуска операции. */
export enum EnumSalesHookSource {
    /** Вебхук робота Битрикс (после окна тишины event-silent). */
    ROBOT = 'robot',
    /** Кнопка во фрейме (без silence, с operationId и WS). */
    FRAME = 'frame',
}

/**
 * Конверт элемента, который вебхук-контроллер кладёт в silence-буфер.
 * entityKey нужен подписчику silence для дедупа/замка — сами данные хука
 * для каркаса непрозрачны.
 */
export interface SalesHookRobotEnvelope<TItem = unknown> {
    /** Стабильный ключ сущности, например `lead:42`. */
    entityKey: string;
    data: TItem;
}

/**
 * Полезная нагрузка джобы в EVENT_SALES_HOOK_OPS.
 * Кнопка кладёт один элемент, робот — пачку после окна тишины.
 */
export interface SalesHookJobData<TItem = unknown> {
    hook: EnumSalesHookCode;
    domain: string;
    operationId: string;
    source: EnumSalesHookSource;
    /** socketId фрейма для WS-уведомления; у робота отсутствует. */
    socketId?: string;
    /** Кто инициировал (bxUserId фрейма); у робота отсутствует. */
    initiatorUserId?: number;
    /** Сущности элементов — по ним замок операции. Нет — джоб прошлой версии. */
    entityKeys?: string[];
    /**
     * Действие менеджера (кнопка, робот бизнес-процесса), а не крон: идёт
     * впереди фона и ждёт сброса лимита времени метода, а не отказывает
     * (см. `CallContext.managerAction`).
     */
    managerAction?: boolean;
    /** Сколько раз операция ждала занятую сущность. */
    lockRetries?: number;
    items: TItem[];
}
