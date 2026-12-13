import { PageQueryDto } from '@lib/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsIn,
    IsISO8601,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsString,
    ValidateNested,
} from 'class-validator';
import {
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecPaymentInput,
    OnecPaymentInvoiceRef,
    OnecPaymentState,
    OnecPaymentStatus,
} from '../type/onec-payment.type';

/**
 * Строка расшифровки платежа в 1С: какой счёт и на какую сумму закрывает
 * поступление. По ней сервер находит наш счёт.
 */
export class OnecPaymentInvoiceDto implements OnecPaymentInvoiceRef {
    @ApiProperty({
        description:
            'Номер счёта — тот, что напечатан в нашем счёте (бухгалтер заводит счёт в 1С с нашим номером). Главный ключ поиска. У счёта для наборов для сравнения номер с хвостом: 112-6813-1, 112-6813-2.',
        example: '112-6813',
    })
    @IsString()
    @IsNotEmpty()
    number!: string;

    @ApiProperty({
        description:
            'Сколько из поступления приходится на этот счёт (СуммаПлатежа строки расшифровки). По сумме сервер выбирает версию счёта, если под номером их несколько, и понимает частичную оплату. Допуск сравнения — копейка.',
        example: 50432,
    })
    @IsNumber()
    sum!: number;

    @ApiPropertyOptional({
        description:
            'Дата счёта в 1С, yyyy-MM-dd. Помогает выбрать версию, когда у двух версий номера одинаковая сумма: совпадение с датой выдачи нашего счёта.',
        example: '2026-12-13',
    })
    @IsOptional()
    @IsString()
    date?: string;

    @ApiPropertyOptional({
        description:
            'GUID документа «Счет покупателю Гарант» в 1С. Сохраняется для сверки, на поиск не влияет.',
        example: '9cc435ba-0b41-11e9-9883-28c63f46030b',
    })
    @IsOptional()
    @IsString()
    onecId?: string;

    @ApiPropertyOptional({
        description:
            'Наш ключ счёта (invoice.id), если 1С его знает — из регистра соответствий ГарОбм_СоответствиеID. Сейчас обычно пусто.',
    })
    @IsOptional()
    @IsString()
    externalInvoiceId?: string;
}

/**
 * Поступление из 1С: проведено или отменено. Формат модуля бухгалтера
 * (`СформироватьПакетОплаты`).
 */
export class OnecPaymentRequestDto implements OnecPaymentInput {
    @ApiProperty({
        description:
            'GUID документа «Поступление на расчётный счёт» в 1С. Ключ платежа: отмена и перепроведение приходят с тем же GUID.',
        example: '5f1c2a40-7c9e-11ef-9b6a-00155d0a1f01',
    })
    @IsString()
    @IsNotEmpty()
    paymentId!: string;

    @ApiProperty({
        description:
            'paid — поступление проведено (на каждое проведение, в том числе повторное после исправления); cancelled — проведение отменено. Отмена снимает все доли этого платежа со счетов.',
        enum: Object.values(ONEC_PAYMENT_STATUS),
        example: 'paid',
    })
    @IsIn(Object.values(ONEC_PAYMENT_STATUS))
    status!: OnecPaymentStatus;

    @ApiPropertyOptional({
        description: 'Номер документа поступления в 1С — для журнала и сверки.',
        example: '245',
    })
    @IsOptional()
    @IsString()
    number?: string;

    @ApiPropertyOptional({
        description:
            'Дата поступления, yyyy-MM-dd. Станет датой оплаты счёта и сделки; не пришла — берётся день обработки.',
        example: '2026-12-13',
    })
    @IsOptional()
    @IsString()
    date?: string;

    @ApiPropertyOptional({
        description:
            'ИНН плательщика. Версии счёта с другим ИНН клиента отбрасываются; без номеров счёт ищется по ИНН и сумме. Может отсутствовать.',
        example: '7708450296',
    })
    @IsOptional()
    @IsString()
    inn?: string;

    @ApiProperty({
        description:
            'Сумма поступления (СуммаДокумента). Если расшифровки нет, а в назначении один номер, вся сумма идёт на этот счёт.',
        example: 50432,
    })
    @IsNumber()
    sum!: number;

    @ApiPropertyOptional({
        description:
            'Назначение платежа как есть. Запасной источник номера: всё после «№» до пробела, запятой или точки с запятой («Оплата по счёту № 112-6813 от 13.12.2026»). Просьба присылать: без расшифровки это единственный след номера.',
        example: 'Оплата по счёту № 112-6813 от 13.12.2026, без НДС',
    })
    @IsOptional()
    @IsString()
    purpose?: string;

    @ApiPropertyOptional({
        description:
            'ИНН нашей организации-получателя. У разных организаций номера счетов считаются отдельно и могут совпасть: по ИНН поиск сначала сужается до своей организации. Просьба присылать.',
        example: '2629006843',
    })
    @IsOptional()
    @IsString()
    orgInn?: string;

    @ApiPropertyOptional({
        description:
            'Расшифровка платежа: счета, которые закрывает поступление, и сумма на каждый. Главный источник для поиска. Номер и сумма в каждой строке обязательны.',
        type: [OnecPaymentInvoiceDto],
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => OnecPaymentInvoiceDto)
    invoices?: OnecPaymentInvoiceDto[];
}

/** Фильтр списка операций оплаты. */
export class OnecPaymentListQueryDto extends PageQueryDto {
    @ApiPropertyOptional({
        description:
            'Операции, принятые начиная с этого момента (ISO 8601: дата или дата и время).',
        example: '2026-12-01',
    })
    @IsOptional()
    @IsISO8601()
    from?: string;

    @ApiPropertyOptional({
        description:
            'Только в этом состоянии: queued — ждёт обработки, matched — разложена по счетам, unmatched — спорная или счёт не найден, resolved — привязана вручную, failed — обработка упала.',
        enum: Object.values(ONEC_PAYMENT_STATE),
        example: 'unmatched',
    })
    @IsOptional()
    @IsIn(Object.values(ONEC_PAYMENT_STATE))
    state?: OnecPaymentState;
}
