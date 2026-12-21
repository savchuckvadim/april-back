import {
    checkEditorSettingValue,
    describeJsonError,
} from '../lib/app-setting-editor-value';
import { EVENT_TAG_LIMITS } from '../lib/event-tags.const';
import { PORTAL_APP_SETTING_EDITOR } from '../portal-app-settings.schema';

/**
 * Настройки с JSON-редактором: битый JSON потребитель молча читает как
 * «не задано», поэтому он не сохраняется; каталог признаков ложится в БД
 * уже разобранным тем же parseEventTags, что у потребителя.
 */

const JSON_SETTING = {
    code: 'report_view_labels',
    name: 'Вид отчёта: свои названия показателей',
    editor: PORTAL_APP_SETTING_EDITOR.json,
};
const TAGS_SETTING = {
    code: 'event_tags',
    name: 'Признаки событий (JSON)',
    editor: PORTAL_APP_SETTING_EDITOR.eventTags,
};

const lawForum = {
    code: 'law_forum',
    title: 'Юрфорум',
    types: ['presentation'],
};

describe('checkEditorSettingValue: общий JSON-редактор', () => {
    it('годный JSON сохраняется как прислали — форматирование владельца не трогаем', () => {
        const value = '{\n  "ev:presentation_plan": "Назначенная"\n}';
        expect(checkEditorSettingValue(JSON_SETTING, value)).toEqual({
            ok: true,
            value,
            warnings: [],
        });
    });

    it('пустая строка и пробелы — законное «пусто», проходят как есть', () => {
        expect(checkEditorSettingValue(JSON_SETTING, '')).toEqual({
            ok: true,
            value: '',
            warnings: [],
        });
        expect(checkEditorSettingValue(JSON_SETTING, '  ').ok).toBe(true);
    });

    it('битый JSON — отказ с названием, кодом настройки и местом ошибки', () => {
        const check = checkEditorSettingValue(JSON_SETTING, '{\n  "a": 1,\n}');
        expect(check.ok).toBe(false);
        if (check.ok) return;
        expect(check.error).toContain(
            '«Вид отчёта: свои названия показателей»',
        );
        expect(check.error).toContain('(report_view_labels)');
        expect(check.error).toMatch(/строка 3, столбец 1/);
        expect(check.error).toContain('Значение не сохранено');
    });

    it('оборванный JSON — отказ с пояснением про незакрытую скобку', () => {
        const check = checkEditorSettingValue(JSON_SETTING, '[{"a":1}');
        expect(check.ok).toBe(false);
        if (check.ok) return;
        expect(check.error).toMatch(/строка|оборвался/);
    });

    it('у общего редактора форма JSON не проверяется: объект, массив, число — годны', () => {
        expect(checkEditorSettingValue(JSON_SETTING, '[1,2]').ok).toBe(true);
        expect(checkEditorSettingValue(JSON_SETTING, '42').ok).toBe(true);
    });
});

describe('checkEditorSettingValue: каталог признаков', () => {
    it('годный каталог сохраняется нормализованным (компактный JSON)', () => {
        const check = checkEditorSettingValue(
            TAGS_SETTING,
            JSON.stringify([lawForum], null, 2),
        );
        expect(check).toEqual({
            ok: true,
            value: JSON.stringify([lawForum]),
            warnings: [],
        });
    });

    it('негодные записи, повтор и автоматический признак отброшены — с предупреждениями', () => {
        const check = checkEditorSettingValue(
            TAGS_SETTING,
            JSON.stringify([
                lawForum,
                { code: 'Bad Code', title: 'Плохой' },
                { ...lawForum, title: 'Повтор' },
                { code: 'taken_to_work', title: 'Взят в работу' },
                'мусор',
            ]),
        );
        expect(check.ok).toBe(true);
        if (!check.ok) return;
        expect(JSON.parse(check.value)).toEqual([lawForum]);
        expect(check.warnings).toEqual([
            'запись №2 («Bad Code») отброшена',
            'запись №3 («law_forum») отброшена',
            'запись №4 («taken_to_work») отброшена',
            'запись №5 отброшена',
        ]);
    });

    it('первая запись с кодом негодна, повтор годен — отброшена именно первая', () => {
        const check = checkEditorSettingValue(
            TAGS_SETTING,
            JSON.stringify([{ code: 'law_forum', title: '' }, lawForum]),
        );
        expect(check.ok).toBe(true);
        if (!check.ok) return;
        expect(check.warnings).toEqual(['запись №1 («law_forum») отброшена']);
    });

    it('вырезанное предзаполнение (не UF_, не компания) — в предупреждениях', () => {
        const check = checkEditorSettingValue(
            TAGS_SETTING,
            JSON.stringify([
                { ...lawForum, prefill: { entity: 'company', field: 'TITLE' } },
                {
                    code: 'b',
                    title: 'B',
                    prefill: { entity: 'deal', field: 'UF_CRM_1' },
                },
                {
                    code: 'c',
                    title: 'C',
                    prefill: { entity: 'company', field: 'UF_CRM_2' },
                },
            ]),
        );
        expect(check.ok).toBe(true);
        if (!check.ok) return;
        expect(JSON.parse(check.value)).toHaveLength(3);
        expect(check.warnings).toEqual([
            'у записи №1 («law_forum») отброшено предзаполнение',
            'у записи №2 («b») отброшено предзаполнение',
        ]);
    });

    it('сверх предела записей — лишние в предупреждениях', () => {
        const many = Array.from(
            { length: EVENT_TAG_LIMITS.entries + 2 },
            (_, index) => ({ code: `tag_${index}`, title: `Признак ${index}` }),
        );
        const check = checkEditorSettingValue(
            TAGS_SETTING,
            JSON.stringify(many),
        );
        expect(check.ok).toBe(true);
        if (!check.ok) return;
        expect(JSON.parse(check.value)).toHaveLength(EVENT_TAG_LIMITS.entries);
        expect(check.warnings).toHaveLength(2);
    });

    it('источник продажи: группа сохраняется, неизвестная группа — запись отброшена', () => {
        const source = {
            code: 'sale_src_xo',
            title: 'ХО',
            types: [],
            group: 'sale_source',
        };
        const check = checkEditorSettingValue(
            TAGS_SETTING,
            JSON.stringify([
                lawForum,
                source,
                { code: 'typo', title: 'Опечатка', group: 'sale_sorce' },
            ]),
        );
        expect(check.ok).toBe(true);
        if (!check.ok) return;
        expect(JSON.parse(check.value)).toEqual([lawForum, source]);
        expect(check.warnings).toEqual(['запись №3 («typo») отброшена']);
    });

    it('не массив — отказ: иначе сохранился бы пустой каталог вместо присланного', () => {
        const check = checkEditorSettingValue(
            TAGS_SETTING,
            JSON.stringify(lawForum),
        );
        expect(check.ok).toBe(false);
        if (check.ok) return;
        expect(check.error).toContain('(event_tags)');
        expect(check.error).toContain('ожидался JSON-массив');
    });

    it('битый JSON каталога — отказ, как у общего редактора', () => {
        expect(checkEditorSettingValue(TAGS_SETTING, '[{').ok).toBe(false);
    });

    it('пусто — остаётся пустым, а не превращается в «[]»', () => {
        expect(checkEditorSettingValue(TAGS_SETTING, '')).toEqual({
            ok: true,
            value: '',
            warnings: [],
        });
    });
});

describe('describeJsonError', () => {
    it('смещение из сообщения движка → строка и столбец', () => {
        const text = 'ab\ncd';
        expect(
            describeJsonError(
                text,
                new SyntaxError('Unexpected token at position 4'),
            ),
        ).toMatch(/^строка 2, столбец 2/);
    });

    it('без смещения и без конца ввода — сообщение как есть', () => {
        expect(describeJsonError('x', new SyntaxError('что-то иное'))).toBe(
            'что-то иное',
        );
    });
});
