import { DEFAULT_WIDGET_CATALOG } from '../widget-catalog.defaults';
import {
    normalizeHandlerUrl,
    widgetCodeOfHandler,
    widgetHandlerUrl,
} from '../widget-handler.util';

describe('widgetHandlerUrl (обработчик виджета в Битриксе)', () => {
    /*
     * Битрикс отвечает фрейму, только пока тот на домене обработчика:
     * обработчик обязан быть на том же домене, что и фронт.
     */
    it('у каждого виджета каталога обработчик — сам адрес фронта', () => {
        for (const widget of DEFAULT_WIDGET_CATALOG) {
            const handler = new URL(widgetHandlerUrl(widget));
            const front = new URL(widget.frontUrl);
            expect(handler.origin + handler.pathname).toBe(
                front.origin + front.pathname,
            );
        }
    });

    it('виджеты с одним фронтом получают разные обработчики', () => {
        const handlers = DEFAULT_WIDGET_CATALOG.map(widgetHandlerUrl);
        expect(new Set(handlers).size).toBe(handlers.length);
    });

    it('параметры адреса фронта сохраняются', () => {
        expect(
            widgetHandlerUrl({
                code: 'event-sales',
                frontUrl: 'https://next.april-app.ru/sales?beta=1',
            }),
        ).toBe(
            'https://next.april-app.ru/sales?beta=1&april_widget=event-sales',
        );
    });
});

describe('widgetCodeOfHandler', () => {
    it('узнаёт виджет по метке, даже если адрес фронта с тех пор сменили', () => {
        expect(
            widgetCodeOfHandler(
                'https://old-front.example.ru/kp?april_widget=konstructor',
            ),
        ).toBe('konstructor');
    });

    it('чужой адрес и не адрес — null', () => {
        expect(widgetCodeOfHandler('https://other.example.ru/h')).toBeNull();
        expect(widgetCodeOfHandler('не адрес')).toBeNull();
    });
});

describe('normalizeHandlerUrl', () => {
    it('один и тот же адрес в разной записи совпадает', () => {
        expect(normalizeHandlerUrl('https://Next.April-App.ru:443/sales')).toBe(
            normalizeHandlerUrl('https://next.april-app.ru/sales'),
        );
    });

    it('не адрес возвращается как есть', () => {
        expect(normalizeHandlerUrl('handler')).toBe('handler');
    });
});
