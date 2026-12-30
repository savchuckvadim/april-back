import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    Param,
    ParseEnumPipe,
    Post,
    Query,
    Res,
} from '@nestjs/common';
import {
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiProduces,
    ApiQuery,
    ApiResponse,
    ApiTags,
} from '@nestjs/swagger';
import { Response } from 'express';
import { OfferPdfGenerateDto } from '../dto/offer-pdf-generate.dto';
import {
    OfferPdfGenerateResponseDto,
    OfferPdfTemplateItemDto,
    OfferPdfTextPictureItemDto,
} from '../dto/offer-pdf-response.dto';
import { OfferPdfTemplateCode } from '../model/offer-pdf-template-code';
import { listTextPictures } from '../pictures/list-text-pictures.util';
import { OfferPdfGenerateService } from '../services/offer-pdf-generate.service';
import { OfferPdfStylePreviewService } from '../services/offer-pdf-style-preview.service';
import { listOfferPdfTemplates } from '../templates/offer-pdf-template.registry';

/**
 * КП в PDF из встроенных JSX-шаблонов — альтернатива генерации по
 * Word-шаблону (offer-word): без LibreOffice/Gotenberg, с теми же данными.
 */
@ApiTags('Konstructor')
@Controller('offer-pdf')
export class OfferPdfController {
    constructor(
        private readonly generateService: OfferPdfGenerateService,
        private readonly stylePreviewService: OfferPdfStylePreviewService,
    ) {}

    @ApiOperation({
        summary: 'Список PDF-шаблонов КП',
        description:
            'Встроенные стили: код, название, описание, есть ли титульник, гаммы и какие настройки стиль задаёт сам.',
    })
    @ApiOkResponse({ type: [OfferPdfTemplateItemDto] })
    @Get('templates')
    listTemplates(): OfferPdfTemplateItemDto[] {
        return listOfferPdfTemplates();
    }

    @ApiOperation({
        summary: 'Картинки для текста КП',
        description:
            'Картинки, которые можно поставить во фразу об акции и письмо тегом «[подарок]». Конструктор показывает их в окне выбора и вставляет в текст тег.',
    })
    @ApiOkResponse({ type: [OfferPdfTextPictureItemDto] })
    // список меняется только с выкладкой, а весит вместе с картинками сотни килобайт
    @Header('Cache-Control', 'public, max-age=3600')
    @Get('pictures')
    listPictures(): OfferPdfTextPictureItemDto[] {
        return listTextPictures();
    }

    @ApiOperation({
        summary: 'Превью PDF-стиля КП',
        description:
            'Первая страница стиля (титульник или первый лист) на образце «Гарант-Офис» — миниатюра для выбора стиля. Данные вымышленные.',
    })
    // параметр с пайпом-экземпляром Swagger сам не описал — без него orval не генерирует клиент
    @ApiParam({
        name: 'code',
        enum: OfferPdfTemplateCode,
        enumName: 'OfferPdfTemplateCode',
        description: 'Код стиля',
    })
    @ApiQuery({
        name: 'palette',
        required: false,
        type: String,
        description:
            'Код гаммы (palettes в списке стилей); не задан или неизвестен — первая гамма',
    })
    @ApiProduces('application/pdf')
    @ApiResponse({
        status: 200,
        description: 'PDF из одной страницы',
        schema: { type: 'string', format: 'binary' },
    })
    @Get('templates/:code/preview')
    async stylePreview(
        @Param('code', new ParseEnumPipe(OfferPdfTemplateCode))
        code: OfferPdfTemplateCode,
        @Res() res: Response,
        @Query('palette') palette?: string,
    ): Promise<void> {
        const preview = await this.stylePreviewService.preview(code, palette);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
            'Content-Disposition',
            `inline; filename="offer-style-${code}.pdf"`,
        );
        res.setHeader('Content-Length', preview.buffer.length.toString());
        // собрано без картинок или логотипа — браузеру не запоминать: файлы занесут, превью сменится
        res.setHeader(
            'Cache-Control',
            preview.complete ? 'public, max-age=3600' : 'no-store',
        );
        res.end(preview.buffer);
    }

    @ApiOperation({
        summary: 'Предпросмотр КП в PDF',
        description:
            'Собирает документ и отдаёт PDF в ответе, ничего не сохраняя. Для панели предпросмотра в конструкторе. Если у каждого варианта своя страница (режим independent), отдаёт склейку всех вариантов, в том числе при separateDocuments: предпросмотр показывает всё, что будет напечатано. Стадию «КП» варианты от предпросмотра не получают.',
    })
    @ApiProduces('application/pdf')
    @ApiResponse({
        status: 200,
        description: 'PDF-файл документа',
        schema: { type: 'string', format: 'binary' },
    })
    @HttpCode(200)
    @Post('preview')
    async preview(
        @Body() dto: OfferPdfGenerateDto,
        @Res() res: Response,
    ): Promise<void> {
        const rendered = await this.generateService.preview(dto);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
            'Content-Disposition',
            'inline; filename="offer-preview.pdf"',
        );
        res.setHeader('Content-Length', rendered.buffer.length.toString());
        res.setHeader('X-Render-Duration-Ms', rendered.durationMs.toString());
        res.end(rendered.buffer);
    }

    @ApiOperation({
        summary: 'Сформировать КП в PDF',
        description:
            'Сохраняет PDF в хранилище и возвращает публичную ссылку на файл. У нескольких вариантов с отдельными страницами (independent) варианты склеиваются в один файл, а при separateDocuments или сбое склейки сохраняются файлом на вариант: все файлы перечислены в links. После генерации варианты переводятся в стадию «КП». Если в запросе есть invoice с включённым needGeneralInvoice или needManyInvoices, следом счета рисуются сразу в PDF тем же движком, что КП (без Word-шаблона и LibreOffice, по тем же данным, что идут в Word-счёт; печать и подписи по settings.withStamps, QR для оплаты из реквизитов поставщика), прикрепляются к сделке с типом счёта и добавляются в тот же комментарий таймлайна; ссылки на них — в invoiceLinks. Если счёт собрать не удалось, КП всё равно отдаётся, а причина приходит в warnings.',
    })
    @ApiOkResponse({ type: OfferPdfGenerateResponseDto })
    @HttpCode(200)
    @Post('generate')
    generate(
        @Body() dto: OfferPdfGenerateDto,
    ): Promise<OfferPdfGenerateResponseDto> {
        return this.generateService.generate(dto);
    }
}
