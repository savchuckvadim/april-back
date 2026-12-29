import type { WidgetCatalogItem } from './widget-catalog.defaults';

/**
 * Метка виджета в адресе обработчика: `…/sales?april_widget=event-sales`.
 * По ней узнаём СВОИ привязки в ответе placement.get — даже если адрес
 * фронта с тех пор сменили — и различаем виджеты с одним фронтом
 * («Гарант КП» продаж и сервиса). Фронт метку не читает.
 */
export const WIDGET_HANDLER_PARAM = 'april_widget';

/**
 * Адрес обработчика виджета для placement.bind — САМ фронт виджета.
 *
 * Не роутер api.pbx с переходом на фронт: окно Битрикса отвечает фрейму,
 * только пока тот живёт на домене зарегистрированного обработчика
 * (applayout.js сверяет origin каждого сообщения). После перехода на другой
 * домен BX24/b24jssdk ждёт ответа бесконечно, и виджет висит на заставке —
 * так и было на april-dev 28.12.2026.
 *
 * Плата за это: сменили адрес фронта — на порталах нужно нажать «Обновить
 * виджеты» (синхронизация поставит новый адрес и снимет старый).
 */
export function widgetHandlerUrl(
    widget: Pick<WidgetCatalogItem, 'code' | 'frontUrl'>,
): string {
    const url = new URL(widget.frontUrl);
    url.searchParams.set(WIDGET_HANDLER_PARAM, widget.code);
    return url.toString();
}

/** Код виджета из метки в адресе обработчика; null — метки нет. */
export function widgetCodeOfHandler(handler: string): string | null {
    return parseUrl(handler)?.searchParams.get(WIDGET_HANDLER_PARAM) ?? null;
}

/** Адрес в одном виде — чтобы сравнивать наш и тот, что вернул Битрикс. */
export function normalizeHandlerUrl(handler: string): string {
    return parseUrl(handler)?.toString() ?? handler;
}

function parseUrl(value: string): URL | null {
    try {
        return new URL(value);
    } catch {
        return null;
    }
}
