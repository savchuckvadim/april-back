import { ApiProperty } from '@nestjs/swagger';
import { CompetitorMatch, ParsedPhone, PersonName } from '@lib/data-import';
import {
    PBX_CONCURENT_BRAND_CODES,
    PbxConcurentBrandCode,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';

const BRAND_CODES = Object.values(PBX_CONCURENT_BRAND_CODES);

/** Номер телефона после нормализации. */
export class DataImportPhoneDto implements ParsedPhone {
    @ApiProperty({
        description:
            'Номер в виде для записи в Битрикс: +7XXXXXXXXXX для российских, иначе +<цифры>.',
        type: String,
        example: '+79282132288',
    })
    value: string;

    @ApiProperty({
        description:
            'Ключ сравнения: последние 10 цифр. По нему склеиваются одинаковые номера и ищутся дубли.',
        type: String,
        example: '9282132288',
    })
    key: string;
}

/** ФИО человека (ИП или контакта) в полях Битрикса. */
export class DataImportPersonDto implements PersonName {
    @ApiProperty({
        description:
            'Фамилия (LAST_NAME). null — ФИО не из трёх или двух слов, всё ушло в Имя.',
        type: String,
        nullable: true,
        example: 'Таскина',
    })
    lastName: string | null;

    @ApiProperty({
        description: 'Имя (NAME) — обязательное в Битриксе.',
        type: String,
        example: 'Елена',
    })
    name: string;

    @ApiProperty({
        description: 'Отчество (SECOND_NAME).',
        type: String,
        nullable: true,
        example: 'Александровна',
    })
    secondName: string | null;
}

/** Конкурент, распознанный по тексту клиента. */
export class DataImportCompetitorDto implements CompetitorMatch {
    @ApiProperty({
        description:
            'Исходный текст ячейки «Конкурент» — пишется строкой как есть.',
        type: String,
        example: 'Система Главбух 106171,8',
    })
    raw: string;

    @ApiProperty({
        description:
            'Код бренда — item-код поля «Конкуренты». Нераспознанное — other («Другое»).',
        type: String,
        enum: BRAND_CODES,
        example: 'action',
    })
    brand: PbxConcurentBrandCode;

    @ApiProperty({
        description:
            'Комплект конкурента («Главбух», «Максимум», «Проф»); нет — null.',
        type: String,
        nullable: true,
        example: 'Главбух',
    })
    kit: string | null;

    @ApiProperty({
        description:
            'Распознан ли текст словарём. false — бренд «Другое», владельцу уйдёт оповещение.',
        type: Boolean,
        example: true,
    })
    recognized: boolean;
}
