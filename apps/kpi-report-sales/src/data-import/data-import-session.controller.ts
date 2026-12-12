import {
    Body,
    Controller,
    Get,
    HttpCode,
    Param,
    Post,
    Query,
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiBody,
    ApiConflictResponse,
    ApiForbiddenResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import {
    DataImportActorRequestDto,
    DataImportDomainQueryDto,
    DataImportDuplicatesStartRequestDto,
    DataImportStatusQueryDto,
} from './dto/data-import-request.dto';
import { DataImportStatusResponseDto } from './dto/data-import-session.dto';
import { DataImportSavedPreviewResponseDto } from './dto/data-import-upload-response.dto';
import {
    DATA_IMPORT_START_FORBIDDEN,
    dataImportForbiddenDescription,
} from './services/data-import-access.service';
import { DataImportReadProtected } from './services/data-import-read-protected.decorator';
import {
    DATA_IMPORT_CANCEL_FORBIDDEN,
    DataImportCancelUseCase,
} from './use-cases/data-import-cancel.use-case';
import {
    DATA_IMPORT_DUPLICATES_AFTER_WRITE,
    DataImportDuplicatesStartUseCase,
} from './use-cases/data-import-duplicates-start.use-case';
import {
    DATA_IMPORT_PREVIEW_UNAVAILABLE,
    DataImportSavedPreviewUseCase,
} from './use-cases/data-import-saved-preview.use-case';
import {
    DATA_IMPORT_NOT_FOUND,
    DataImportStatusUseCase,
} from './use-cases/data-import-status.use-case';

const IMPORT_ID_PARAM = {
    name: 'importId',
    description: 'Номер загрузки из ответа POST data-import/preview.',
    example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
} as const;

/**
 * Сессия загрузки: проверка дублей с порталом (только чтение Битрикса),
 * её ход и итог, остановка. Тяжёлая работа — в очереди KPI_DATA_IMPORT,
 * ход — WS-событиями data-import:duplicates:* и этой ручкой GET.
 *
 * Все ручки — только с ключом сессии портала, проверка всегда (без режима
 * «только лог»). Запуск и остановка — своим порталом и от своего имени:
 * guard сверяет domain и requesterUserId тела с ключом. Чтение (GET) —
 * только своим порталом: guard query не читает, domain из query сверяет с
 * порталом ключа DataImportReadProtected; сотрудник на чтении не сверяется.
 */
@ApiTags('Data Import')
@ApiBearerAuth()
@Controller('data-import')
export class DataImportSessionController {
    constructor(
        private readonly status: DataImportStatusUseCase,
        private readonly start: DataImportDuplicatesStartUseCase,
        private readonly cancelUseCase: DataImportCancelUseCase,
        private readonly savedPreview: DataImportSavedPreviewUseCase,
    ) {}

    @DataImportReadProtected()
    @Get(':importId')
    @ApiOperation({
        summary: 'Состояние загрузки',
        description:
            'Кто и когда загрузил файл, состояние (загружено, проверка дублей ' +
            'в очереди, идёт, готова, упала, остановлена), ход проверки в ' +
            'процентах и штуках, итог проверки и страница списка совпадений по ' +
            'компаниям. Видят все сотрудники портала. Нужен ключ сессии портала ' +
            '(Bearer), он проверяется всегда; загрузки другого портала ' +
            'недоступны (403).',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiOkResponse({
        type: DataImportStatusResponseDto,
        description: 'Состояние загрузки.',
    })
    @ApiNotFoundResponse({ description: DATA_IMPORT_NOT_FOUND })
    async getStatus(
        @Param('importId') importId: string,
        @Query() query: DataImportStatusQueryDto,
    ): Promise<DataImportStatusResponseDto> {
        return this.status.execute(query.domain, importId, {
            offset: query.offset,
            limit: query.limit,
        });
    }

    @DataImportReadProtected()
    @Get(':importId/preview')
    @ApiOperation({
        summary: 'Предпросмотр сохранённой загрузки',
        description:
            'Тот же предпросмотр, что отдала загрузка файла (POST data-import/preview): ' +
            'сводка, колонки, конкуренты, все замечания по строкам и первые компании, ' +
            'плюс номер загрузки. Нужен, чтобы снова открыть загрузку из списка или по ' +
            'адресу. Файл заново не разбирается, в Битрикс не обращается. Разбор файла ' +
            'хранится 7 дней — после этого 404. Видят все сотрудники портала. Нужен ключ ' +
            'сессии портала (Bearer), он проверяется всегда; загрузки другого портала ' +
            'недоступны (403).',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiOkResponse({
        type: DataImportSavedPreviewResponseDto,
        description: 'Предпросмотр загрузки.',
    })
    @ApiNotFoundResponse({
        description: `${DATA_IMPORT_NOT_FOUND} Или: ${DATA_IMPORT_PREVIEW_UNAVAILABLE}`,
    })
    async getPreview(
        @Param('importId') importId: string,
        @Query() query: DataImportDomainQueryDto,
    ): Promise<DataImportSavedPreviewResponseDto> {
        return this.savedPreview.execute(query.domain, importId);
    }

    @ApiForbiddenResponse({
        description: dataImportForbiddenDescription(
            DATA_IMPORT_START_FORBIDDEN,
        ),
    })
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @Post(':importId/duplicates')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Запустить проверку дублей загрузки',
        description:
            'Ставит в очередь проверку всех компаний загрузки с порталом: ИНН ' +
            '(реквизиты и поля ИНН компании, в том числе старые поля портала), ' +
            'телефоны и почты (компании и контакты), точное название. В Битрикс ' +
            'ничего не пишется. Ответ сразу; ход — WS-событиями ' +
            'data-import:duplicates:progress/done/error/cancelled и GET ' +
            'data-import/:importId. Идущая проверка не дублируется, готовая ' +
            'перезапускается только с forceRefresh; после начала записи — ' +
            'только после отката (409). Запускать может автор загрузки и ' +
            'суперпользователь April (иначе 403). Нужен ключ сессии портала ' +
            '(Bearer), он проверяется всегда; запуск — только от своего имени.',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiBody({
        type: DataImportDuplicatesStartRequestDto,
        description: 'Портал, кто запускает, WS-подключение.',
    })
    @ApiOkResponse({
        type: DataImportStatusResponseDto,
        description: 'Состояние загрузки после постановки в очередь.',
    })
    @ApiNotFoundResponse({ description: DATA_IMPORT_NOT_FOUND })
    @ApiConflictResponse({ description: DATA_IMPORT_DUPLICATES_AFTER_WRITE })
    async startDuplicates(
        @Param('importId') importId: string,
        @Body() dto: DataImportDuplicatesStartRequestDto,
    ): Promise<DataImportStatusResponseDto> {
        return this.start.execute(importId, dto);
    }

    @ApiForbiddenResponse({
        description: dataImportForbiddenDescription(
            DATA_IMPORT_CANCEL_FORBIDDEN,
        ),
    })
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @Post(':importId/cancel')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Остановить проверку дублей или запись',
        description:
            'Останавливает ждущую или идущую проверку дублей или запись ' +
            'загрузки в Битрикс. Остановить может автор загрузки (тот, кто ' +
            'загрузил файл) и суперпользователь April (иначе 403). Ждущая задача снимается сразу, идущая — перед следующей ' +
            'пачкой. Остановленную запись продолжает POST data-import/:importId/start. ' +
            'Нужен ключ сессии портала (Bearer), он проверяется всегда; ' +
            'остановка — только от своего имени.',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiBody({
        type: DataImportActorRequestDto,
        description: 'Портал и кто останавливает.',
    })
    @ApiOkResponse({
        type: DataImportStatusResponseDto,
        description: 'Состояние загрузки после запроса остановки.',
    })
    @ApiNotFoundResponse({ description: DATA_IMPORT_NOT_FOUND })
    async cancel(
        @Param('importId') importId: string,
        @Body() dto: DataImportActorRequestDto,
    ): Promise<DataImportStatusResponseDto> {
        return this.cancelUseCase.execute(importId, dto);
    }
}
