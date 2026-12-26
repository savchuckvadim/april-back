import { deletionItemsText, splitLinkedRows } from '../lib/deletion-items.util';
import {
    CLIENT_TABLE_RULES,
    PORTAL_TABLE_RULES,
} from '../lib/linked-tables.registry';
import { domainSpellings } from '../lib/domain-spellings.util';

const rows = (table: string, count: number, more = false) => ({
    table,
    count,
    more,
});

describe('splitLinkedRows', () => {
    it('служебное и настройки исчезнут вместе с порталом, остальное мешает', () => {
        const { blockers, removable } = splitLinkedRows(
            [
                rows('kpi_day_sync', 12),
                rows('portal_app_settings', 1),
                rows('portal_users', 3),
            ],
            PORTAL_TABLE_RULES,
        );

        expect(removable.map(item => item.title)).toEqual([
            'Загруженные данные отчёта KPI',
            'Настройки приложений',
        ]);
        expect(blockers).toEqual([
            {
                title: 'Сотрудники в кабинете',
                count: 3,
                more: false,
                hint: null,
            },
        ]);
    });

    it('незнакомая таблица мешает удалению', () => {
        const { blockers, removable } = splitLinkedRows(
            [rows('new_feature_rows', 1)],
            PORTAL_TABLE_RULES,
        );

        expect(removable).toEqual([]);
        expect(blockers[0].title).toBe('Таблица «new_feature_rows»');
    });

    it('таблица с именем свойства объекта — тоже незнакомая', () => {
        const { blockers } = splitLinkedRows(
            [rows('constructor', 1)],
            PORTAL_TABLE_RULES,
        );
        expect(blockers).toHaveLength(1);
    });

    it('одинаковые названия складываются, пустые таблицы не показываются', () => {
        const { removable, blockers } = splitLinkedRows(
            [
                rows('kpi_day_values', 1000, true),
                rows('kpi_call_facts', 5),
                rows('smarts', 0),
            ],
            PORTAL_TABLE_RULES,
        );

        expect(removable).toEqual([
            {
                title: 'Загруженные данные отчёта KPI',
                count: 1005,
                more: true,
                hint: null,
            },
        ]);
        expect(blockers).toEqual([]);
    });

    it('состав того, что можно потерять, меняется только осознанно', () => {
        const removableOf = (rules: typeof PORTAL_TABLE_RULES) =>
            Object.keys(rules)
                .filter(table => rules[table].removable)
                .sort();

        expect(removableOf(PORTAL_TABLE_RULES)).toEqual([
            'app_cache',
            'kpi_call_facts',
            'kpi_day_sync',
            'kpi_day_values',
            'kpi_event_facts',
            'kpi_task_facts',
            'kpi_task_sync',
            'portal_ai_settings',
            'portal_app_settings',
            'timezones',
            'vendor_super_users',
        ]);
        expect(removableOf(CLIENT_TABLE_RULES)).toEqual(['portal_invites']);
    });
});

describe('deletionItemsText', () => {
    it('перечисляет названия и числа', () => {
        const { blockers } = splitLinkedRows(
            [rows('konstructor_invoices', 3), rows('agents', 1000, true)],
            PORTAL_TABLE_RULES,
        );
        expect(deletionItemsText(blockers)).toBe(
            'Счета — 3, Поставщики — больше 1000',
        );
    });
});

describe('domainSpellings', () => {
    it('только целые написания одного домена', () => {
        expect(domainSpellings('garant.bitrix24.ru')).toEqual([
            'garant.bitrix24.ru',
            'https://garant.bitrix24.ru',
            'https://garant.bitrix24.ru/',
            'http://garant.bitrix24.ru',
            'http://garant.bitrix24.ru/',
        ]);
    });

    it('сохранённое написание тоже ищется', () => {
        expect(domainSpellings('https://Company.bitrix24.ru/crm/')).toEqual([
            'https://Company.bitrix24.ru/crm/',
            'company.bitrix24.ru',
            'https://company.bitrix24.ru',
            'https://company.bitrix24.ru/',
            'http://company.bitrix24.ru',
            'http://company.bitrix24.ru/',
        ]);
    });

    it('домена нет — искать нечего; не домен — ищем как записан', () => {
        expect(domainSpellings(null)).toEqual([]);
        expect(domainSpellings('  ')).toEqual([]);
        expect(domainSpellings('тест')).toEqual(['тест']);
    });
});
