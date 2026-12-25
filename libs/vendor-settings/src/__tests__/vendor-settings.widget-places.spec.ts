import {
    KNOWN_WIDGET_PLACES,
    type KnownWidgetPlaceCode,
    WIDGET_PLACE_SECTION_CODES,
    WIDGET_PLACE_SECTIONS,
    type WidgetPlaceSection,
    widgetPlaceName,
} from '../vendor-settings.widget-places';
import { WIDGET_PLACE_CODE_RE } from '../vendor-settings.widgets';

const codes: readonly string[] = KNOWN_WIDGET_PLACES.map(place => place.code);

const codesOf = (section: WidgetPlaceSection): string[] =>
    KNOWN_WIDGET_PLACES.filter(place => place.section === section).map(
        place => place.code,
    );

describe('справочник мест встройки', () => {
    it('коды и названия без повторов, каждый код — код места Битрикса', () => {
        expect(new Set(codes).size).toBe(codes.length);
        const names = KNOWN_WIDGET_PLACES.map(place => place.name);
        expect(new Set(names).size).toBe(names.length);
        for (const { code, name } of KNOWN_WIDGET_PLACES) {
            expect(code).toMatch(WIDGET_PLACE_CODE_RE);
            // Простое русское название: кода места в нём нет.
            expect(name).toMatch(/^[А-ЯЁ]/);
            expect(name).not.toMatch(/_|undefined/);
        }
    });

    it('у каждого места есть раздел, пустых разделов нет, порядок разделов — показа', () => {
        for (const place of KNOWN_WIDGET_PLACES) {
            expect(WIDGET_PLACE_SECTION_CODES).toContain(place.section);
        }
        for (const { code, title } of WIDGET_PLACE_SECTIONS) {
            expect(codesOf(code).length).toBeGreaterThan(0);
            expect(title).toMatch(/[А-ЯЁа-яё]/);
        }
        expect(WIDGET_PLACE_SECTION_CODES).toEqual([
            'crm-card',
            'crm-list',
            'crm-other',
            'tasks',
            'chats',
            'telephony',
            'profile',
            'groups',
            'other',
        ]);
    });

    it('шаблоны CRM: у каждого свой набор карточек', () => {
        const cardsOf = (suffix: string): string[] =>
            codes
                .filter(
                    code => code.startsWith('CRM_') && code.endsWith(suffix),
                )
                .map(code => code.slice('CRM_'.length, -suffix.length));
        const main = [
            'LEAD',
            'DEAL',
            'CONTACT',
            'COMPANY',
            'QUOTE',
            'SMART_INVOICE',
        ];

        expect(cardsOf('_DETAIL_TAB')).toEqual([...main, 'ORDER']);
        expect(cardsOf('_DETAIL_ACTIVITY')).toEqual([...main, 'ORDER']);
        expect(cardsOf('_DETAIL_TOOLBAR')).toEqual(main);
        expect(cardsOf('_ACTIVITY_TIMELINE_MENU')).toEqual([
            'LEAD',
            'DEAL',
            'QUOTE',
            'SMART_INVOICE',
        ]);
        expect(cardsOf('_DOCUMENTGENERATOR_BUTTON')).toEqual(main);
        expect(cardsOf('_LIST_MENU')).toEqual([...main, 'ACTIVITY']);
        expect(cardsOf('_LIST_TOOLBAR')).toEqual([...main, 'ORDER']);
        expect(cardsOf('_ROBOT_DESIGNER_TOOLBAR')).toEqual([
            'LEAD',
            'DEAL',
            'SMART_INVOICE',
        ]);
    });

    it('названия — по-русски, в нужном падеже', () => {
        expect(widgetPlaceName('CRM_DEAL_DETAIL_TAB')).toBe(
            'Вкладка в карточке сделки',
        );
        expect(widgetPlaceName('CRM_DEAL_DETAIL_ACTIVITY')).toBe(
            'Кнопка над таймлайном сделки',
        );
        expect(widgetPlaceName('CRM_SMART_INVOICE_DETAIL_TAB')).toBe(
            'Вкладка в карточке счёта',
        );
        expect(widgetPlaceName('CRM_QUOTE_LIST_TOOLBAR')).toBe(
            'Кнопка над списком предложений',
        );
        expect(widgetPlaceName('CRM_DYNAMIC_183_DETAIL_TAB')).toBe(
            'CRM_DYNAMIC_183_DETAIL_TAB',
        );
    });

    it('право: у CRM — crm, у пункта левого меню — не нужно', () => {
        for (const { code, scope } of KNOWN_WIDGET_PLACES) {
            if (code.startsWith('CRM_')) expect(scope).toBe('crm');
        }
        expect(
            KNOWN_WIDGET_PLACES.find(place => place.code === 'LEFT_MENU')
                ?.scope,
        ).toBeNull();
    });

    it('мест, которые нам не подходят, в справочнике нет', () => {
        expect(codes).not.toContain('IM_SMILES_SELECTOR');
        expect(codes).not.toContain('SETTING_CONNECTOR');
        expect(codes.filter(code => code.includes('DYNAMIC'))).toEqual([]);
    });

    it('тип кода — точное перечисление, а не string', () => {
        // Станет string — следующая строка перестанет собираться.
        const isWide: string extends KnownWidgetPlaceCode ? true : false =
            false;
        // @ts-expect-error — у заказа нет такого места
        const wrong: KnownWidgetPlaceCode = 'CRM_ORDER_DETAIL_TOOLBAR';

        expect(isWide).toBe(false);
        expect(codes).not.toContain(wrong);
    });
});
