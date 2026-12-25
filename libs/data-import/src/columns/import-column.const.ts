/**
 * Колонки импорта базы клиентов.
 *
 * Единственный источник правды для шаблона xlsx, распознавания заголовков
 * чужого файла и подписей в предпросмотре. Синонимы сравниваются в сжатом
 * виде (см. compactText): регистр, пробелы, «ё», скобки и знаки не важны.
 *
 * `multi` — колонку можно встретить в файле несколько раз
 * («Номер телефона 1», «Номер телефона 2»): значения складываются через
 * запятую. Для остальных при повторе берётся первое непустое значение.
 *
 * Строка-пример шаблона — заведомо выдуманные данные: ИНН с верной
 * контрольной суммой, но с кодом инспекции 7700, которого нет (настоящий
 * ИНН в примере попал бы дублем на портал клиента), телефоны +7 900 000-00-0x,
 * почты @example.ru.
 */
export const IMPORT_COLUMNS = [
    {
        key: 'title',
        title: 'Название',
        required: true,
        multi: false,
        hint: 'Название компании или ИП. Строки с одинаковым ИНН (а без ИНН — с одинаковым названием) склеиваются в одну компанию.',
        example: 'ООО «Ромашка»',
        synonyms: [
            'Название компании',
            'Компания',
            'Наименование',
            'Организация',
            'Клиент',
        ],
    },
    {
        key: 'inn',
        title: 'ИНН',
        required: false,
        multi: false,
        hint: '10 цифр — организация, 12 цифр — ИП. Проверяется контрольная сумма.',
        example: '7700000009',
        synonyms: ['ИНН компании', 'ИНН клиента'],
    },
    {
        key: 'region',
        title: 'Регион',
        required: false,
        multi: false,
        hint: 'Регион клиента — как строка.',
        example: 'Ростовская область',
        synonyms: ['Область', 'Город'],
    },
    {
        key: 'legalAddress',
        title: 'Юридический адрес',
        required: false,
        multi: false,
        hint: 'Нужен для реквизита. Реквизит создаётся по ИНН, адрес — если указан.',
        example: 'г. Ростов-на-Дону, ул. Садовая, д. 1',
        synonyms: ['Юр. адрес', 'Юр адрес', 'Адрес', 'Адрес регистрации'],
    },
    {
        key: 'specialistCityPhone',
        title: 'Городской номер специалиста',
        required: false,
        multi: true,
        hint: 'Рабочий городской номер контактного лица. Можно несколько через запятую.',
        example: '+7 495 000-00-01',
        synonyms: ['Рабочий телефон', 'Городской телефон', 'Телефон рабочий'],
    },
    {
        key: 'specialistMobilePhone',
        title: 'Мобильный номер специалиста',
        required: false,
        multi: true,
        hint: 'Мобильный контактного лица. Каждая строка — отдельный контакт компании. Приписку после номера («доп. личный») перенесём в комментарий.',
        example: '+7 900 000-00-02',
        synonyms: [
            'Мобильный',
            'Мобильный телефон',
            'Телефон',
            'Телефоны',
            'Номер телефона',
            'Номер телефона 1',
            'Номер телефона 2',
            'Номер телефона 3',
            'Телефон специалиста',
            'Телефон контакта',
        ],
    },
    {
        key: 'companyPhone',
        title: 'Номер компании (секретариат)',
        required: false,
        multi: true,
        hint: 'Общий номер организации — пишется в компанию, а не в контакт.',
        example: '+7 495 000-00-03',
        synonyms: [
            'Телефон компании',
            'Секретариат',
            'Приёмная',
            'Номер компании',
        ],
    },
    {
        key: 'specialistEmail',
        title: 'Почта специалиста',
        required: false,
        multi: true,
        hint: 'Почта контактного лица.',
        example: 'ivanov@example.ru',
        synonyms: [
            'Почта',
            'E-mail',
            'Email',
            'Эл. почта',
            'Электронная почта',
            'Почта контакта',
        ],
    },
    {
        key: 'companyEmail',
        title: 'Почта компании',
        required: false,
        multi: true,
        hint: 'Общая почта организации — пишется в компанию.',
        example: 'info@example.ru',
        synonyms: ['E-mail компании', 'Email компании', 'Общая почта'],
    },
    {
        key: 'source',
        title: 'Источник',
        required: false,
        multi: false,
        hint: 'Откуда клиент.',
        example: 'Холодный обзвон',
        synonyms: ['Источник клиента'],
    },
    {
        key: 'comment',
        title: 'Комментарий',
        required: false,
        multi: true,
        hint: 'Любой текст — попадёт в комментарий компании.',
        example: 'Перезвонить в январе',
        synonyms: ['Комментарии', 'Примечание', 'Заметка'],
    },
    {
        key: 'currency',
        title: 'Валюта',
        required: false,
        multi: false,
        hint: 'Пусто — рубли. Понимаем «руб», «₽», «RUB», «USD», «EUR».',
        example: 'RUB',
        synonyms: [],
    },
    {
        key: 'amount',
        title: 'Сумма (сколько платят)',
        required: false,
        multi: false,
        hint: 'Сколько клиент платит конкуренту или нам. Если у компании несколько строк, суммы сложим. Число, копейки через запятую.',
        example: '12500,50',
        synonyms: ['Сумма', 'Стоимость', 'Цена'],
    },
    {
        key: 'segment',
        title: 'Сегмент клиента',
        required: false,
        multi: false,
        hint: 'Сегмент — как строка.',
        example: 'Коммерция',
        synonyms: ['Сегмент'],
    },
    {
        key: 'listName',
        title: 'Название списка',
        required: false,
        multi: false,
        hint: 'Название базы или списка, из которого клиент.',
        example: 'База Ростов 2026',
        synonyms: ['Список', 'База'],
    },
    {
        key: 'competitor',
        title: 'Конкурент',
        required: false,
        multi: false,
        hint: 'Чем пользуется клиент: «Консультант плюс Проф», «Система Главбух», «Чужой ГАРАНТ». Распознаём бренд и комплект. Несколько конкурентов — отдельными строками.',
        example: 'Консультант плюс Проф',
        synonyms: ['Конкуренты', 'Система конкурента', 'Чем пользуется'],
    },
    {
        key: 'position',
        title: 'Должность',
        required: false,
        multi: false,
        hint: 'Должность контактного лица.',
        example: 'Главный бухгалтер',
        synonyms: ['Должность специалиста', 'Должность контакта'],
    },
    {
        key: 'fullName',
        title: 'ФИО специалиста',
        required: false,
        multi: false,
        hint: 'Фамилия Имя Отчество — в этом порядке. Без ФИО контакт назовём по должности.',
        example: 'Иванова Мария Петровна',
        synonyms: [
            'ФИО',
            'Контактное лицо',
            'Контакт',
            'Специалист',
            'ФИО контакта',
        ],
    },
] as const;

export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
export type ImportColumnKey = ImportColumn['key'];

export const IMPORT_COLUMN_KEYS = IMPORT_COLUMNS.map(
    column => column.key,
) as readonly ImportColumnKey[];

/** Описание колонки по ключу. */
export function getImportColumn(key: ImportColumnKey): ImportColumn {
    const column = IMPORT_COLUMNS.find(item => item.key === key);
    if (!column) throw new Error(`Неизвестная колонка импорта: ${key}`);
    return column;
}
