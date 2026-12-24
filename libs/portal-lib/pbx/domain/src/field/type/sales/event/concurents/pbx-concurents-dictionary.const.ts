import {
    PBX_SALES_EVENT_FIELD_ITEM_CODES,
    PbxSalesEventFieldItemCode,
} from '../pbx-sales-event-field.type';

/**
 * Словарь синонимов конкурентов для поля «Конкуренты» (`concurents_multiple`).
 *
 * Данные, не логика: сопоставление «текст клиента → бренд + комплект»
 * живёт в `@lib/data-import` (competitor-match). Коды брендов — item-коды
 * поля `concurents_multiple`, поэтому новый бренд сначала добавляется
 * в items поля, потом сюда.
 *
 * Все строки сравниваются в «сжатом» виде: нижний регистр, «ё» → «е»,
 * без пробелов, кавычек, «+», «-» и прочих знаков. Поэтому «к+» здесь
 * записано как есть, а совпадёт с «К +», «к+», «К».
 */

/** Код бренда конкурента — item-код поля «Конкуренты». */
export type PbxConcurentBrandCode =
    PbxSalesEventFieldItemCode<'concurents_multiple'>;

export const PBX_CONCURENT_BRAND_CODES =
    PBX_SALES_EVENT_FIELD_ITEM_CODES.concurents_multiple;

/** Комплект конкурента: каноническое название и его написания. */
export interface PbxConcurentKit {
    readonly name: string;
    readonly synonyms: readonly string[];
}

export interface PbxConcurentDictionaryEntry {
    readonly brand: PbxConcurentBrandCode;
    /** Написания бренда целиком (без комплекта). */
    readonly synonyms: readonly string[];
    /**
     * Начала строки, после которых идёт комплект: «Консультант плюс Проф»,
     * «ГАРАНТ-Максимум». Совпадение — только по границе слова.
     */
    readonly prefixes: readonly string[];
    /**
     * Общие слова, после которых бренд узнаётся ТОЛЬКО по известному
     * комплекту: «Система Главбух» — Актион, «Система Привет» — нет.
     */
    readonly kitOnlyPrefixes: readonly string[];
    /** Известные комплекты бренда. */
    readonly kits: readonly PbxConcurentKit[];
    /** Комплект без бренда тоже узнаёт бренд («Главбух» → Актион). */
    readonly standaloneKits: boolean;
    /** Неизвестный хвост после бренда считать комплектом как есть. */
    readonly freeKit: boolean;
}

const ACTION_KITS: readonly PbxConcurentKit[] = [
    { name: 'Главбух', synonyms: ['главбух', 'главный бухгалтер'] },
    { name: 'Юрист', synonyms: ['юрист'] },
    { name: 'Кадры', synonyms: ['кадры', 'кадровик'] },
    { name: 'Госфинансы', synonyms: ['госфинансы'] },
    { name: 'Госзаказ', synonyms: ['госзаказ'] },
    {
        name: 'Генеральный директор',
        synonyms: ['генеральный директор', 'гендиректор'],
    },
    {
        name: 'Финансовый директор',
        synonyms: ['финансовый директор', 'финдиректор'],
    },
    { name: 'Коммерческий директор', synonyms: ['коммерческий директор'] },
    { name: 'Охрана труда', synonyms: ['охрана труда'] },
    { name: 'Экология', synonyms: ['экология'] },
    { name: 'Образование', synonyms: ['образование'] },
    { name: 'Культура', synonyms: ['культура'] },
    { name: 'Медицина', synonyms: ['медицина', 'здравоохранение'] },
    { name: 'Ценообразование', synonyms: ['ценообразование'] },
    { name: 'Секретарь', synonyms: ['секретарь'] },
    { name: 'Сметы', synonyms: ['сметы', 'сметчик'] },
    // Линейки из выгрузок баз Актиона (garantservisvoronezh, 17.12.2026):
    // «ЭС "Главный врач"», «ВИП-версия базы данных "Завуч: …"» и т. п.
    { name: 'Главный врач', synonyms: ['главный врач', 'главврач'] },
    { name: 'Главная медсестра', synonyms: ['главная медсестра'] },
    {
        name: 'Управление многоквартирным домом',
        synonyms: ['управление многоквартирным домом', 'умд'],
    },
    { name: 'Завуч', synonyms: ['завуч'] },
    { name: 'Экономика ЛПУ', synonyms: ['экономика лпу'] },
    { name: 'Промбезопасность', synonyms: ['промбезопасность'] },
    { name: 'Консилиум', synonyms: ['консилиум'] },
    { name: 'Строительство', synonyms: ['строительство'] },
    { name: 'Актион 360', synonyms: ['360'] },
    // Линейки из выгрузки 23.12.2026 (garantservisvoronezh), решение владельца 24.12.2026.
    { name: 'Методист детского сада', synonyms: ['методист детского сада'] },
    { name: 'Продажи', synonyms: ['продажи'] },
];

/**
 * Обозначения линеек Актиона в его выгрузках: «БСС "Система Главбух"»
 * (бизнес-справочная система), «ЭС "Госфинансы"», «КСС», «ЮСС», «ФСС»;
 * версии базы данных — «ВИП-версия базы данных "Завуч"».
 */
const ACTION_LINE_PREFIXES: readonly string[] = [
    ...['бсс', 'эс', 'ксс', 'юсс', 'фсс'].flatMap(line => [
        line,
        `${line} система`,
    ]),
    'вип версия базы данных',
    'премиальная версия базы данных',
];

const GARANT_KITS: readonly PbxConcurentKit[] = [
    { name: 'Максимум', synonyms: ['максимум'] },
    { name: 'Офис', synonyms: ['офис'] },
    { name: 'Эксперт', synonyms: ['эксперт'] },
    { name: 'Престиж', synonyms: ['престиж'] },
    { name: 'Аэро', synonyms: ['аэро'] },
    { name: 'Юрист', synonyms: ['юрист'] },
    { name: 'Бухгалтер', synonyms: ['бухгалтер'] },
];

const KONS_PLUS_KITS: readonly PbxConcurentKit[] = [
    { name: 'Проф', synonyms: ['проф'] },
    { name: 'Эксперт', synonyms: ['эксперт'] },
    {
        name: 'Бюджетные организации',
        synonyms: ['бюджетные организации', 'бюджет'],
    },
    { name: 'Бухгалтер', synonyms: ['бухгалтер'] },
    { name: 'Юрист', synonyms: ['юрист'] },
    { name: 'Кадровик', synonyms: ['кадровик'] },
    { name: 'Строитель', synonyms: ['строитель'] },
];

const B = PBX_CONCURENT_BRAND_CODES;

/** Бренд без комплектов: только написания целиком. */
const plainBrand = (
    brand: PbxConcurentBrandCode,
    synonyms: readonly string[],
    prefixes: readonly string[] = [],
): PbxConcurentDictionaryEntry => ({
    brand,
    synonyms,
    prefixes,
    kitOnlyPrefixes: [],
    kits: [],
    standaloneKits: false,
    freeKit: prefixes.length > 0,
});

export const PBX_CONCURENTS_DICTIONARY: readonly PbxConcurentDictionaryEntry[] =
    [
        {
            brand: B.kons_plus,
            synonyms: [
                'консультант+',
                'консультант плюс',
                'консультантплюс',
                'консультант',
                'конс',
                'конс+',
                'кп',
                'к+',
                'к плюс',
            ],
            prefixes: [
                'консультант плюс',
                'консультант',
                'конс',
                'кп',
                'к плюс',
                'к+',
            ],
            kitOnlyPrefixes: [],
            kits: KONS_PLUS_KITS,
            standaloneKits: false,
            freeKit: true,
        },
        {
            brand: B.action,
            synonyms: ['актион', 'aktion', 'action', 'актион медиа'],
            prefixes: ['актион', 'система актион', ...ACTION_LINE_PREFIXES],
            // «Справочная система» — общие слова: в prefixes любой хвост стал бы комплектом Актиона.
            kitOnlyPrefixes: [
                'система',
                'системы',
                'журнал',
                'справочная система',
                'справочная система система',
            ],
            kits: ACTION_KITS,
            standaloneKits: true,
            freeKit: true,
        },
        {
            brand: B.garant_other,
            synonyms: [
                'гарант',
                'чужой гарант',
                'гарант другой партнер',
                'гарант другого партнера',
                'garant',
            ],
            prefixes: ['чужой гарант', 'гарант', 'система гарант'],
            kitOnlyPrefixes: [],
            kits: GARANT_KITS,
            standaloneKits: false,
            freeKit: true,
        },
        plainBrand(B.kodex, ['кодекс', 'kodeks'], ['кодекс']),
        plainBrand(
            B.tech_expert,
            ['техэксперт', 'тех эксперт', 'techexpert'],
            ['техэксперт'],
        ),
        plainBrand(B.kontur, ['контур норматив', 'контур', 'контур.норматив']),
        plainBrand(B.bitrix, ['1с итс', '1c итс', '1с', '1c', 'итс', '1с:итс']),
        plainBrand(B.my_business, ['мое дело', 'моедело']),
        plainBrand(B.case_look, ['caselook', 'case look', 'кейслук']),
        plainBrand(B.audar_info, ['аюдар инфо', 'аюдар', 'ayudar']),
        plainBrand(B.internet, ['интернет']),
        plainBrand(B.magazine, ['журналы']),
    ];
