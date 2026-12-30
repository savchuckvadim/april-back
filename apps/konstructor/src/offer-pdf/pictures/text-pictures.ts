/** Картинка, которую менеджер ставит в текст КП тегом: «[подарок] Месяц в подарок» */
export interface TextPicture {
    /** Код и имя файла в `files/` без расширения */
    readonly code: string;
    /** Слово тега: в тексте стоит `[слово]` */
    readonly word: string;
}

/**
 * Картинки для фразы об акции и письма. Список короткий намеренно: каждая
 * проверена на печати. Слово — то, что менеджер видит в поле ввода и может
 * набрать сам, поэтому менять его нельзя: тег лежит в сохранённых КП.
 * Новая картинка — строка здесь и файл `files/<код>.png`.
 */
export const TEXT_PICTURES: readonly TextPicture[] = [
    { code: 'gift', word: 'подарок' },
    { code: 'rocket', word: 'ракета' },
    { code: 'smile', word: 'улыбка' },
    { code: 'heart', word: 'сердце' },
    { code: 'fire', word: 'огонь' },
    { code: 'star', word: 'звезда' },
    { code: 'trophy', word: 'кубок' },
    { code: 'money', word: 'деньги' },
    { code: 'lightning', word: 'молния' },
    { code: 'idea', word: 'идея' },
    { code: 'check', word: 'галочка' },
    { code: 'calendar', word: 'календарь' },
    { code: 'handshake', word: 'рукопожатие' },
    { code: 'target', word: 'цель' },
    { code: 'growth', word: 'рост' },
    { code: 'clock', word: 'часы' },
];
