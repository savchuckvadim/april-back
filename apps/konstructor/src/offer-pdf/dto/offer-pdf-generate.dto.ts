import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsEnum,
    IsOptional,
    IsString,
    MaxLength,
    ValidateNested,
} from 'class-validator';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ComplectCompositionDto } from '@app/konstructor/modules/inner-deal/dto/complect-composition.dto';
import { NextPeriodProperty } from '@app/konstructor/modules/invoice-number-guard/dto/next-period-field';
import {
    SalesDocumentPresentationDto,
    SalesFlowProperty,
    SalesPresentationProperty,
} from '@app/konstructor/modules/sales-document-flow/dto/sales-flow-fields';
import {
    InvoiceDataDto,
    OfferWordByTemplateGenerateDto,
} from '../../offer-word/dto/offer-word-generate-request.dto';
import {
    DocumentFieldDescriptionMode,
    DocumentFieldViewMode,
} from '../model/offer-document-settings.type';
import { OfferPdfSettingsInput } from '../model/offer-pdf-settings';
import { OfferPdfTemplateCode } from '../model/offer-pdf-template-code';

/** Настройки документа; любое поле можно не передавать. */
export class OfferPdfSettingsDto implements OfferPdfSettingsInput {
    @ApiPropertyOptional({
        description:
            'Сколько описания наполнения: нет (только названия), мало, средне, много.',
        enum: DocumentFieldDescriptionMode,
        default: DocumentFieldDescriptionMode.SMALL,
    })
    @IsOptional()
    @IsEnum(DocumentFieldDescriptionMode)
    descriptionMode?: DocumentFieldDescriptionMode;

    @ApiPropertyOptional({
        description: 'Вид наполнения: список, таблица, таблица с разделами.',
        enum: DocumentFieldViewMode,
        default: DocumentFieldViewMode.LIST,
    })
    @IsOptional()
    @IsEnum(DocumentFieldViewMode)
    viewMode?: DocumentFieldViewMode;

    @ApiPropertyOptional({
        description:
            'Сопроводительное письмо. false: КП без письма, печать и подпись поставщика, что стоят под ним, тоже не печатаются (withStamps на них не влияет). Без поля КП печатается с письмом, как раньше. У стиля, где письмо стоит на промо-странице (moderne), страница тоже не печатается.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    withLetter?: boolean;

    @ApiPropertyOptional({
        description:
            'Блок подписи руководителя и печати под письмом. Без письма (withLetter: false) не печатается.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    withStamps?: boolean;

    @ApiPropertyOptional({
        description: 'Контакты менеджера в подвале каждой страницы.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    withManager?: boolean;

    @ApiPropertyOptional({
        description: 'Сначала таблица цен, потом наполнение (иначе наоборот).',
        type: Boolean,
        default: false,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    isPriceFirst?: boolean;

    @ApiPropertyOptional({
        description: 'Фраза об акции под таблицей цен.',
        type: String,
        example: 'Скидка действует до конца месяца',
        nullable: true,
    })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    salePhrase?: string | null;

    @ApiPropertyOptional({
        description:
            'Титульный лист перед письмом. Действует у стилей, где титульник есть; у остальных игнорируется.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    withCover?: boolean;

    @ApiPropertyOptional({
        description:
            'Промо-страница после титульника (о системе, о сервисе). Действует у стилей, где она есть (hasPromo); у остальных игнорируется.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    withPromo?: boolean;

    @ApiPropertyOptional({
        description:
            'Показывать скидку в таблице цен КП: колонку «Скидка» и цену до скидки. false: колонки нет, в «Цене» цена со скидкой, в итогах и в остальном КП скидки тоже нет. Без поля скидка показывается, как раньше. На счёт настройка не влияет: в счёте скидка видна всегда, когда она есть у строк.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    showDiscount?: boolean;
}

/**
 * Сопроводительное письмо; пустые поля шаблон заполняет сам. Выключается
 * настройкой `settings.withLetter`: тогда письмо в документ не попадает.
 */
export class OfferPdfLetterDto {
    @ApiPropertyOptional({
        description: 'Обращение над текстом письма.',
        type: String,
        example: 'Уважаемый Иван Иванович!',
    })
    @IsOptional()
    @IsString()
    @MaxLength(200)
    appeal?: string;

    @ApiPropertyOptional({
        description:
            'Текст письма. Разметка: <color>…</color> — акцент, <bold>…</bold> — жирный, <red>…</red> — красный; абзацы — перевод строки.',
        type: String,
        example:
            'Благодарим за интерес к системе <color>ГАРАНТ</color>.\nНаправляем коммерческое предложение.',
    })
    @IsOptional()
    @IsString()
    @MaxLength(5000)
    text?: string;
}

/**
 * Запрос на КП в PDF: те же данные, что для Word-шаблона (цены, наполнение,
 * реквизиты, получатель, менеджер), без полей Word-шаблона, плюс код
 * PDF-шаблона, настройки, письмо и номер документа. Счёт необязателен: он
 * рисуется сразу в PDF тем же движком, что КП, по данным счёта Word-КП.
 */
export class OfferPdfGenerateDto extends OmitType(
    OfferWordByTemplateGenerateDto,
    [
        'templateId',
        // у Word-КП оба поля обязательны, у PDF-КП они необязательны и описаны ниже
        'invoiceTemplateId',
        'invoice',
        'isWord',
        'withoutQueue',
        'onlyBitrixSave',
        // у PDF-КП флаг письма лежит в settings.withLetter
        'withLetter',
    ] as const,
) {
    @ApiPropertyOptional({
        description:
            'Данные счёта: нужен ли общий счёт и счета по наборам для сравнения, дата оплаты, номер. Нужен хотя бы один из флагов needGeneralInvoice и needManyInvoices: тогда после КП счета рисуются сразу в PDF (без Word-шаблона и LibreOffice) по тем же данным, что идут в Word-счёт: реквизиты поставщика, получатель, строки, итоги. Печать и подписи идут по settings.withStamps, QR для оплаты печатается, когда он загружен у реквизитов поставщика (роль qr). Скидка в счёте видна всегда, когда она есть у строк. Без поля счёт не делается. Превью (preview) счёт не собирает никогда.',
        type: InvoiceDataDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => InvoiceDataDto)
    invoice?: InvoiceDataDto;

    @ApiPropertyOptional({
        description:
            'Не используется: счёт PDF-КП рисуется без Word-шаблона. Поле оставлено, чтобы прежние запросы проходили проверку.',
        type: String,
        example: '',
    })
    @IsOptional()
    @IsString()
    invoiceTemplateId?: string;

    @ApiPropertyOptional({
        description:
            'Код встроенного PDF-шаблона (список — GET /offer-pdf/templates).',
        enum: OfferPdfTemplateCode,
        enumName: 'OfferPdfTemplateCode',
        default: OfferPdfTemplateCode.CLASSIC,
    })
    @IsOptional()
    @IsEnum(OfferPdfTemplateCode)
    templateCode?: OfferPdfTemplateCode;

    @ApiPropertyOptional({
        description:
            'Гамма стиля (коды — в palettes списка стилей). Не задана или неизвестна — первая гамма стиля.',
        type: String,
        example: 'garant',
    })
    @IsOptional()
    @IsString()
    @MaxLength(40)
    palette?: string;

    @ApiPropertyOptional({
        description: 'Настройки документа.',
        type: OfferPdfSettingsDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => OfferPdfSettingsDto)
    settings?: OfferPdfSettingsDto;

    @ApiPropertyOptional({
        description: 'Сопроводительное письмо.',
        type: OfferPdfLetterDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => OfferPdfLetterDto)
    letter?: OfferPdfLetterDto;

    @ApiPropertyOptional({
        description: 'Исходящий номер документа — печатается как «Исх. № …».',
        type: String,
        example: 'КП-1042',
    })
    @IsOptional()
    @IsString()
    @MaxLength(50)
    documentNumber?: string;

    @ApiPropertyOptional({
        description:
            'Загрузить файл на Диск Битрикса и написать в таймлайн сделки. По умолчанию — да; false — только файл и ссылка на сервере.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    saveToDeal?: boolean;

    @ApiPropertyOptional({
        type: [DocumentVariantDto],
        description:
            'Варианты комплекта — по одному payload на каждый, как у Word-КП (generate-multi). Без них или с одним вариантом КП печатается из полей запроса. Настройки PDF (settings, letter, documentNumber, стиль, гамма) общие для всех вариантов.',
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DocumentVariantDto)
    variants?: DocumentVariantDto[];

    @ApiPropertyOptional({
        type: ComplectCompositionDto,
        description:
            'Настройки сборки нескольких вариантов: режим (compare, multi_contract, single_contract) и настройки КП. Без них несколько вариантов печатаются как compare: открывается первый, остальные показываются наборами «для сравнения», если включён showAlternatives.',
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => ComplectCompositionDto)
    composition?: ComplectCompositionDto;

    @SalesFlowProperty()
    salesFlow?: boolean;

    @SalesPresentationProperty()
    presentation?: SalesDocumentPresentationDto;

    @NextPeriodProperty()
    isNextPeriod?: boolean;
}
