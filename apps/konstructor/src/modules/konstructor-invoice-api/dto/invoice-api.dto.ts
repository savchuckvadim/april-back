import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    InvoiceSetKind,
    InvoiceStatus,
} from '@app/konstructor/modules/konstructor-invoice';
import { InvoicePayLinkDto } from './invoice-pay-link.dto';

/** Список счетов сделки (и варианта) для вкладки «Счета» конструктора. */
export class KonstructorInvoiceListDto {
    @ApiProperty({
        description: 'Домен портала Битрикс.',
        type: String,
        example: 'april-garant.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description: 'Сделка, из которой открыт конструктор.',
        type: Number,
        example: 105819,
    })
    @IsInt()
    @Min(1)
    dealId: number;

    @ApiPropertyOptional({
        description:
            'Элемент смарта «Варианты комплекта»: показать только счета ' +
            'этого варианта. Не задан — счета всей сделки.',
        type: Number,
        example: 5231,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    variantSmartId?: number;
}

/** Действие над счётом (аннулировать, вернуть в работу, удалить). */
export class KonstructorInvoiceActionDto {
    @ApiProperty({
        description: 'Домен портала Битрикс.',
        type: String,
        example: 'april-garant.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description:
            'Сделка, на вкладке которой открыт счёт: счёт чужой сделки ' +
            'отвечает 404.',
        type: Number,
        example: 105819,
    })
    @IsInt()
    @Min(1)
    dealId: number;

    @ApiProperty({
        description:
            'Id сотрудника Битрикса, который делает действие. Нужен только ' +
            'для сверки с пользователем сессии (чужой id даёт 403). Автор ' +
            'действия и подпись комментария в сделке берутся из сессии, не ' +
            'из тела.',
        type: String,
        example: '447',
    })
    @IsString()
    @IsNotEmpty()
    requesterUserId: string;
}

/** Строка счёта: что напечатано в документе. */
export class KonstructorInvoiceRowDto {
    @ApiProperty({
        description: 'Название позиции в счёте.',
        type: String,
        example: 'Гарант-Юрист: Интернет, 3 ОД',
    })
    name: string;

    @ApiProperty({
        description: 'Количество.',
        type: Number,
        example: 1,
    })
    quantity: number;

    @ApiProperty({
        description: 'Сумма по строке, рубли.',
        type: Number,
        example: 45000,
    })
    sum: number;
}

/** Счёт журнала с вычисленными на бэке доступными действиями. */
export class KonstructorInvoiceItemDto {
    @ApiProperty({
        description: 'Id строки журнала (uuid): им вызываются действия.',
        type: String,
        example: '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
    })
    id: string;

    @ApiProperty({
        description: 'Номер счёта, как он напечатан в документе.',
        type: String,
        example: '112-551',
    })
    number: string;

    @ApiProperty({
        description:
            'Версия счёта под этим номером, с 1: другой состав под тем же ' +
            'номером даёт новую версию.',
        type: Number,
        example: 1,
    })
    version: number;

    @ApiProperty({
        description:
            'У номера есть версия новее. Оплата заменённой версии ' +
            'сохраняется, поэтому счёт остаётся в списке.',
        type: Boolean,
        example: false,
    })
    superseded: boolean;

    @ApiProperty({
        description: 'Дата выдачи счёта (ISO 8601, день).',
        type: String,
        example: '2026-12-16T00:00:00.000Z',
    })
    issuedAt: string;

    @ApiProperty({
        description: 'Сделка счёта.',
        type: Number,
        example: 105819,
    })
    dealId: number;

    @ApiProperty({
        description:
            'Вариант комплекта (элемент смарта «Варианты комплекта»); ' +
            'null — счёт на несколько вариантов сразу или вариант неизвестен.',
        type: Number,
        nullable: true,
        example: 5231,
    })
    variantSmartId: number | null;

    @ApiProperty({
        description:
            'Набор счёта: `general` — общий, `alternative` — набор для ' +
            'сравнения.',
        enum: Object.values(INVOICE_SET_KIND),
        example: 'general',
    })
    setKind: InvoiceSetKind;

    @ApiProperty({
        description:
            'Индекс набора внутри общих наборов или наборов для сравнения.',
        type: Number,
        nullable: true,
        example: 0,
    })
    setIndex: number | null;

    @ApiProperty({
        description: 'Название комплекта, как оно напечатано в счёте.',
        type: String,
        nullable: true,
        example: 'Гарант-Юрист',
    })
    complectTitle: string | null;

    @ApiProperty({
        description: 'Название поставки.',
        type: String,
        nullable: true,
        example: 'Интернет, 3 ОД',
    })
    supplyTitle: string | null;

    @ApiProperty({
        description: 'Вид договора.',
        type: String,
        nullable: true,
        example: 'paid',
    })
    contractType: string | null;

    @ApiProperty({
        description: 'Тип клиента: физлицо, ИП, организация и т.д.',
        type: String,
        nullable: true,
        example: 'org',
    })
    clientType: string | null;

    @ApiProperty({
        description: 'ИНН клиента; пуст, если счёт разрешили без ИНН.',
        type: String,
        nullable: true,
        example: '7707083893',
    })
    clientInn: string | null;

    @ApiProperty({
        description: 'Название клиента.',
        type: String,
        nullable: true,
        example: 'ООО «Ромашка»',
    })
    clientName: string | null;

    @ApiProperty({
        description: 'Название поставщика (наша организация).',
        type: String,
        nullable: true,
        example: 'ООО «Гарант-Офис»',
    })
    providerName: string | null;

    @ApiProperty({
        description: 'ИНН поставщика.',
        type: String,
        nullable: true,
        example: '7701234567',
    })
    providerInn: string | null;

    @ApiProperty({
        description: 'Итог счёта, рубли.',
        type: Number,
        example: 45000,
    })
    sum: number;

    @ApiProperty({
        description: 'Строки счёта.',
        type: [KonstructorInvoiceRowDto],
    })
    rows: KonstructorInvoiceRowDto[];

    @ApiProperty({
        description:
            'Ссылка на файл счёта: файл в сделке на Диске Битрикса, а ' +
            'без него файл на нашем сервере.',
        type: String,
        nullable: true,
        example: 'https://april-garant.bitrix24.ru/disk/downloadFile/123/',
    })
    fileUrl: string | null;

    @ApiProperty({
        description:
            'Статус: `issued` — выдан, `partial` — оплачен частично, `paid` ' +
            '— оплачен, `cancelled` — аннулирован.',
        enum: Object.values(INVOICE_STATUS),
        example: 'issued',
    })
    status: InvoiceStatus;

    @ApiProperty({
        description: 'Дата последней оплаты (ISO 8601); оплат нет — null.',
        type: String,
        nullable: true,
        example: null,
    })
    paidAt: string | null;

    @ApiProperty({
        description: 'Оплачено всего, рубли; оплат нет — null.',
        type: Number,
        nullable: true,
        example: null,
    })
    paidSum: number | null;

    @ApiProperty({
        description:
            'Когда счёт аннулировали (ISO 8601); не аннулирован — null.',
        type: String,
        nullable: true,
        example: null,
    })
    cancelledAt: string | null;

    @ApiProperty({
        description:
            'Счёт можно аннулировать: он не оплачен и по нему нет активных ' +
            'долей платежей 1С.',
        type: Boolean,
        example: true,
    })
    canCancel: boolean;

    @ApiProperty({
        description: 'Счёт можно вернуть в работу: он аннулирован.',
        type: Boolean,
        example: false,
    })
    canRestore: boolean;

    @ApiProperty({
        description:
            'Счёт можно удалить: он аннулирован и без истории оплат (нет ' +
            'долей платежей 1С, в том числе снятых, и операций 1С по счёту).',
        type: Boolean,
        example: false,
    })
    canRemove: boolean;

    @ApiProperty({
        description:
            'Ссылка на оплату счёта, если её уже создавали; иначе null. ' +
            'Поле заполнено, пока на портале включена настройка «Ссылка на ' +
            'оплату счёта для физлиц».',
        type: InvoicePayLinkDto,
        nullable: true,
    })
    payLink: InvoicePayLinkDto | null;

    @ApiProperty({
        description:
            'Можно ли показать кнопку «Ссылка на оплату»: настройка портала ' +
            'включена, клиент — физлицо, статус «выдан» или «частично ' +
            'оплачен», версия актуальная, поставщик сопоставлен с ' +
            'организацией сервера оплат, остаток больше нуля.',
        type: Boolean,
        example: true,
    })
    payLinkAvailable: boolean;
}

/** Ответ аннулирования: счёт и предупреждения. */
export class KonstructorInvoiceCancelResponseDto extends KonstructorInvoiceItemDto {
    @ApiProperty({
        description:
            'Предупреждения. Если по счёту выдана ссылка на оплату, она ' +
            'продолжает работать: менеджер предупреждает клиента. Пустой ' +
            'массив, если предупреждений нет.',
        type: [String],
        example: [],
    })
    warnings: string[];
}

/** Счета сделки: свежие первыми, все версии. */
export class KonstructorInvoiceListResponseDto {
    @ApiProperty({
        description:
            'Счета сделки (варианта), свежие первыми, со всеми версиями. ' +
            'Журнал на портале выключен — пустой список.',
        type: [KonstructorInvoiceItemDto],
    })
    items: KonstructorInvoiceItemDto[];
}

/** Ответ удаления счёта. */
export class KonstructorInvoiceRemoveResponseDto {
    @ApiProperty({
        description: 'Счёт удалён из журнала.',
        type: Boolean,
        example: true,
    })
    removed: boolean;
}
