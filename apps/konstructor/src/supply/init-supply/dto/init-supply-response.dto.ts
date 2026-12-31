import { ApiProperty } from '@nestjs/swagger';

/**
 * Ответ `POST konstructor/init-supply`.
 *
 * `id_rpa` — контракт легаси-ручки `/rpa/init_supply`, фронт читает его.
 * Файлы в `rpaFields` заменены на `[имя, <base64:длина>]` — вложения
 * обратно не гоняем.
 *
 * `diskFolderUrl` и `diskWarning` — результат дополнительной выкладки
 * документов на Диск: сбой Диска заявку не роняет. В `diskWarning` приходят
 * и договор со счётом, которые не скачались по ссылке.
 *
 * `timelineWarning` — что не записалось в ленты заявки и сделки: сама заявка
 * при этом создана.
 *
 * `closedVariantIds` — варианты сделки, закрытые стадией «Не состоялся»
 * вместе с заявкой: в поставку идут только проданные.
 *
 * `contactsLinked` и `contactsWarning` — шаг «контакты клиента → в сделку»:
 * привязанные к сделке контакты и причины сбоев (заявку сбой не роняет).
 */
export class InitSupplyResponseDto {
    @ApiProperty({
        description: 'Id элемента RPA «Поставка» (созданного или обновлённого)',
        type: Number,
        nullable: true,
    })
    id_rpa: number | null;

    @ApiProperty({
        description: 'Описание RPA-типа из слепка портала',
        type: Object,
        nullable: true,
    })
    rpaDb: object | null;

    @ApiProperty({ description: 'Id RPA-типа «Поставка» на портале' })
    rpaTypeId: number;

    @ApiProperty({
        description:
            'Служебные поля созданной или обновлённой заявки: id, стадия, название. ' +
            'Пользовательские поля не отдаются: в файловых лежат ссылки с ключом доступа',
        type: Object,
        nullable: true,
    })
    rpaResponse: object | null;

    @ApiProperty({
        description: 'Коды файловых полей сделки, в которые легли документы',
        type: [String],
    })
    dealFileFields: string[];

    @ApiProperty({
        description: 'Поля, записанные в RPA (файлы — без содержимого)',
        type: Object,
    })
    rpaFields: Record<string, unknown>;

    @ApiProperty({
        description:
            'Ссылка на папку документов заявки на Диске Битрикса ' +
            '(«Поставка {id заявки}» или «Перезаключение {id заявки}» в папке сделки). ' +
            'Пусто (null), если документы на Диск не легли: причина в diskWarning',
        type: String,
        nullable: true,
        required: false,
    })
    diskFolderUrl: string | null;

    @ApiProperty({
        description:
            'Причина, если Диск принял документы не полностью или не принял вовсе. ' +
            'Заявка при этом создана, файловые поля заполнены. Сюда же попадает договор или счёт, ' +
            'который не скачался по ссылке из сделки или смарта, а в ответ на запрос без compositionMode ещё и timelineWarning',
        type: String,
        required: false,
    })
    diskWarning?: string;

    @ApiProperty({
        description:
            'Что не записалось в ленту заявки (состав, папка документов) или в ленту сделки (ссылка на заявку). ' +
            'Заявка при этом создана; повторная отправка допишет недостающее, готовые записи не задвоятся. ' +
            'Поля нет, если всё на месте',
        type: String,
        required: false,
    })
    timelineWarning?: string;

    @ApiProperty({
        description:
            'Id элементов смарта «Варианты комплекта», которые заявка перевела в стадию «Не состоялся»: ' +
            'остальные варианты сделки, не вошедшие в список вариантов заявки. ' +
            'Варианты с итогом («Успех», «Отклонён», «Не состоялся») не меняются и сюда не попадают. ' +
            'Поля нет, если закрывать было нечего или заявка пришла без вариантов',
        type: [Number],
        required: false,
    })
    closedVariantIds?: number[];

    @ApiProperty({
        description:
            'Id контактов компании (и формы), которые заявка привязала к сделке: ' +
            'их в сделке не было. Уже привязанные контакты сделки не меняются. ' +
            'Поля нет, если привязывать было нечего',
        type: [Number],
        required: false,
    })
    contactsLinked?: number[];

    @ApiProperty({
        description:
            'Что не удалось с контактами клиента: чтение контактов сделки или компании, ' +
            'привязка контакта к сделке. Заявка при этом создана, в поле контактов лежит ' +
            'собранный список. Поля нет, если всё прошло',
        type: String,
        required: false,
    })
    contactsWarning?: string;
}
