import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
import {
    PAY_LINK_ERROR_CODES,
    PAY_LINK_STATUS,
    type PayLinkErrorCode,
    type PayLinkStatus,
} from '../../invoice-pay-link';

/** Запрос ссылки на оплату счёта физлица. */
export class InvoicePayLinkCreateDto {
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
            'Сделка, на вкладке которой открыт счёт: счёт другой сделки ' +
            'отвечает отказом `PAY_LINK_INVOICE_NOT_FOUND`.',
        type: Number,
        example: 105819,
    })
    @IsInt()
    @Min(1)
    dealId: number;

    @ApiProperty({
        description:
            'E-mail клиента для чека (54-ФЗ). Пробелы по краям обрезаются. ' +
            'Формат проверяет бэк (ошибка `PAY_LINK_INVALID_EMAIL`). Менеджер ' +
            'вводит его в окне, подставляется из контакта сделки. Если ссылка ' +
            'по счёту уже выдана, чек уходит на почту первой выдачи.',
        type: String,
        example: 'client@example.ru',
    })
    @Transform(({ value }: { value: unknown }) =>
        typeof value === 'string' ? value.trim() : value,
    )
    @IsString()
    @MaxLength(254)
    email: string;
}

/** Ссылка на оплату счёта. */
export class InvoicePayLinkDto {
    @ApiProperty({
        description: 'Ссылка на оплату (СБП), которую менеджер отдаёт клиенту.',
        type: String,
        example: 'https://april-garant.ru/pay/abc123',
    })
    payUrl: string;

    @ApiProperty({
        description: 'Ссылка на QR-код оплаты; сервис не дал — null.',
        type: String,
        nullable: true,
        example: null,
    })
    qrUrl: string | null;

    @ApiProperty({
        description:
            'Статус со слов сервиса при выдаче: `pending` — ждёт оплаты, ' +
            '`paid` — оплачена, `unknown` — статус сервиса неизвестен. ' +
            'Вебхука об оплате пока нет: оплата приходит выпиской из 1С и ' +
            'видна в статусе самого счёта.',
        enum: Object.values(PAY_LINK_STATUS),
        example: 'pending',
    })
    status: PayLinkStatus;

    @ApiProperty({
        description: 'E-mail, на который выдана ссылка (для чека).',
        type: String,
        example: 'client@example.ru',
    })
    email: string;

    @ApiProperty({
        description:
            'Сумма, на которую выдана ссылка, рубли (остаток у частично ' +
            'оплаченного счёта на момент выдачи).',
        type: Number,
        example: 45000,
    })
    amount: number;

    @ApiProperty({
        description: 'Когда ссылку создали (ISO 8601).',
        type: String,
        example: '2026-12-21T09:30:00.000Z',
    })
    createdAt: string;

    @ApiProperty({
        description:
            'Ссылка устарела: счёт заменён новой версией или аннулирован. ' +
            'Сервис оплат может принять по ней деньги, фронт показывает ' +
            '«ссылка устарела, но может принимать оплату».',
        type: Boolean,
        example: false,
    })
    stale: boolean;
}

/** Ответ создания ссылки: ссылка и предупреждения. */
export class InvoicePayLinkResponseDto extends InvoicePayLinkDto {
    @ApiProperty({
        description:
            'Предупреждения: ссылка выдана, но побочное действие не удалось ' +
            '(например, комментарий в сделку не записан). Пустой массив, ' +
            'если всё прошло.',
        type: [String],
        example: [],
    })
    warnings: string[];
}

/** Отказ создания ссылки: ответ 400 с кодом для подсказки менеджеру. */
export class InvoicePayLinkErrorDto {
    @ApiProperty({
        description: 'Результат: 1 — ошибка.',
        type: Number,
        example: 1,
    })
    resultCode: number;

    @ApiProperty({
        description: 'Текст для менеджера по-русски.',
        type: String,
        example: 'Сервис оплат не отвечает, попробуйте позже',
    })
    message: string;

    @ApiProperty({
        description:
            'Код причины: настройка выключена, счёт не найден, не физлицо, ' +
            'статус или версия не подходят, нечего оплачивать, поставщик не ' +
            'сопоставлен с организацией сервера оплат, неверный e-mail, ' +
            'сумма изменилась после выдачи ссылки (`PAY_LINK_AMOUNT_CHANGED`), ' +
            'сервис не принял данные, сервис не настроен или не отвечает.',
        enum: Object.values(PAY_LINK_ERROR_CODES),
        type: String,
        example: PAY_LINK_ERROR_CODES.unavailable,
    })
    code: PayLinkErrorCode;
}
