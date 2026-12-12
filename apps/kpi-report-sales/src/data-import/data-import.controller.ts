import {
    Body,
    Controller,
    Get,
    HttpCode,
    Post,
    Query,
    Res,
    UploadedFile,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import {
    ApiBearerAuth,
    ApiBody,
    ApiConsumes,
    ApiOkResponse,
    ApiOperation,
    ApiProduces,
    ApiTags,
} from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import { XLSX_MIME_TYPE } from '@lib/data-import';
import {
    DATA_IMPORT_FILE_FIELD,
    DATA_IMPORT_MAX_FILE_BYTES,
} from './constants/data-import.const';
import {
    DATA_IMPORT_PREVIEW_BODY_SCHEMA,
    DataImportPreviewRequestDto,
} from './dto/data-import-preview-request.dto';
import { DataImportUploadResponseDto } from './dto/data-import-session.dto';
import { DataImportTemplateQueryDto } from './dto/data-import-template-query.dto';
import { CSV_MIME_TYPE } from './services/import-csv-template.builder';
import { DataImportUploadSessionInterceptor } from './services/data-import-upload-session.interceptor';
import { DataImportTemplateUseCase } from './use-cases/data-import-template.use-case';
import { DataImportUploadUseCase } from './use-cases/data-import-upload.use-case';

/**
 * «Загрузка данных» — импорт базы клиентов: шаблон и загрузка файла с
 * предпросмотром. Здесь в Битрикс ничего не пишется и не читается — только
 * файл; загрузка сохраняется сессией (DataImportSessionController).
 *
 * Шаблон открыт (данных клиента в нём нет). Загрузка файла — только своей
 * сессией портала, проверка всегда (без режима «только лог»).
 */
@ApiTags('Data Import')
@Controller('data-import')
export class DataImportController {
    constructor(
        private readonly templateUseCase: DataImportTemplateUseCase,
        private readonly uploadUseCase: DataImportUploadUseCase,
    ) {}

    @Get('template')
    @ApiOperation({
        summary: 'Скачать шаблон загрузки клиентов (.xlsx или .csv)',
        description:
            'Шаблон таблицы для загрузки базы клиентов. xlsx (по умолчанию): лист ' +
            '«Данные» с заголовками всех колонок и строкой-примером и лист «Как ' +
            'заполнять» с пояснениями. csv: заголовки и строка-пример через «;», ' +
            'UTF-8 с BOM — открывается в Excel без порчи кириллицы. Ответ — сам ' +
            'файл, без обёртки { resultCode, data }.',
    })
    @ApiProduces(XLSX_MIME_TYPE, CSV_MIME_TYPE)
    @ApiOkResponse({
        description: 'Файл шаблона.',
        schema: { type: 'string', format: 'binary' },
    })
    async downloadTemplate(
        @Query() query: DataImportTemplateQueryDto,
        @Res() res: Response,
    ): Promise<void> {
        const file = await this.templateUseCase.execute(query.format);
        // @Res — в обход глобальной обёртки ответа (ResponseInterceptor):
        // StreamableFile она превращала в JSON, и в .xlsx уезжал текст.
        res.setHeader('Content-Type', file.mimeType);
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="${file.fileName}"`,
        );
        res.send(file.buffer);
    }

    @ApiBearerAuth()
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @Post('preview')
    @HttpCode(200)
    @UseInterceptors(
        FileInterceptor(DATA_IMPORT_FILE_FIELD, {
            limits: { fileSize: DATA_IMPORT_MAX_FILE_BYTES },
        }),
        // Строго после FileInterceptor: guard сессии работает до разбора
        // multipart, domain и requesterUserId тела сверяются с сессией здесь.
        DataImportUploadSessionInterceptor,
    )
    @ApiConsumes('multipart/form-data')
    @ApiOperation({
        summary: 'Предпросмотр загрузки клиентов из файла',
        description:
            'Разбирает таблицу клиентов (.xlsx или .csv, до 10 МБ и 20 000 строк), ' +
            'нормализует телефоны, почты и ИНН, склеивает строки в компании (по ИНН, ' +
            'без ИНН — по названию) и контакты (по мобильному или почте), распознаёт ' +
            'конкурентов. Возвращает сводку, первые компании и все замечания по строкам, ' +
            'а также номер загрузки (importId): разбор сохраняется на 7 дней для проверки ' +
            'дублей и записи. Тот же файл уже загружали на портал — в ответе когда и под ' +
            'каким номером. В Битрикс не обращается. Ошибка файла целиком — 400 с понятным текстом. ' +
            'Нужен ключ сессии портала (Bearer), он проверяется всегда; домен и сотрудник ' +
            'запроса должны совпадать с сессией, иначе 403.',
    })
    @ApiBody({
        schema: DATA_IMPORT_PREVIEW_BODY_SCHEMA,
        description:
            'Файл таблицы в поле file, домен портала и Bitrix-id загружающего ' +
            '(оба — как в сессии портала).',
    })
    @ApiOkResponse({
        type: DataImportUploadResponseDto,
        description: 'Предпросмотр и номер загрузки.',
    })
    async preview(
        @UploadedFile() file: Express.Multer.File | undefined,
        @Body() dto: DataImportPreviewRequestDto,
    ): Promise<DataImportUploadResponseDto> {
        return await this.uploadUseCase.execute(dto, file);
    }
}
