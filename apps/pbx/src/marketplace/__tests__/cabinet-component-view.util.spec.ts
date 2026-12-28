import { DEFAULT_WIDGET_CATALOG } from '@lib/marketplace-core';
import {
    cabinetComponentTitle,
    isCabinetComponentRelevant,
} from '../lib/cabinet-component-view.util';

const titleOf = (type: string, code: string) =>
    cabinetComponentTitle(
        { component_type: type, component_code: code },
        DEFAULT_WIDGET_CATALOG,
    );

describe('компонент установки глазами человека', () => {
    it('виджет — название из каталога и место встройки словами', () => {
        const title = titleOf('placement', 'LEFT_MENU:report-sales');
        expect(title).toMatch(/^ОП KPI Отчёт — /);
        expect(title).not.toContain('LEFT_MENU');
    });

    it.each(['LEFT_MENU:unknown-widget', 'LEFT_MENU', 'A:b:c', ''])(
        'виджета «%s» в каталоге нет — без названия',
        code => {
            expect(titleOf('placement', code)).toBeNull();
        },
    );

    it('сущности: общая строка названа, шаги — внутренние', () => {
        expect(titleOf('pbx_entities', '')).toBe(
            'Поля, смарт-процессы и справочники',
        );
        expect(titleOf('pbx_entities', 'deal_fields:sales')).toBeNull();
    });

    it('сценарий — по реестру; неизвестная ось — без названия', () => {
        expect(titleOf('smart_scenario', 'cold-call')).toContain('Сценарий');
        expect(titleOf('smart_scenario', 'other')).toBeNull();
        expect(titleOf('other', 'x')).toBeNull();
    });

    it('порталу, заведённому вручную, не обещаем одобрение и архив', () => {
        const relevant = (reason: string | null, approval: string | null) =>
            isCabinetComponentRelevant({ reason_code: reason }, approval);
        expect(relevant('awaiting_approval', null)).toBe(false);
        expect(relevant('bitrix_archive', null)).toBe(false);
        expect(relevant('app_reinstalled', null)).toBe(true);
        expect(relevant(null, null)).toBe(true);
        expect(relevant('awaiting_approval', 'pending')).toBe(true);
        expect(relevant('bitrix_archive', 'approved')).toBe(true);
    });
});
