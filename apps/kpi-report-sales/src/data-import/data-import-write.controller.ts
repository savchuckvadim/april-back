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
    DataImportListResponseDto,
    DataImportPreflightResponseDto,
    DataImportWriteStartResponseDto,
} from './dto/data-import-list.dto';
import { DataImportDomainQueryDto } from './dto/data-import-request.dto';
import { DataImportStatusResponseDto } from './dto/data-import-session.dto';
import {
    DataImportListQueryDto,
    DataImportRollbackRequestDto,
    DataImportWriteStartRequestDto,
} from './dto/data-import-write-request.dto';
import {
    DATA_IMPORT_START_FORBIDDEN,
    dataImportForbiddenDescription,
} from './services/data-import-access.service';
import { DataImportReadProtected } from './services/data-import-read-protected.decorator';
import { DataImportListUseCase } from './use-cases/data-import-list.use-case';
import { DataImportPreflightUseCase } from './use-cases/data-import-preflight.use-case';
import {
    DATA_IMPORT_ROLLBACK_FORBIDDEN,
    DataImportRollbackUseCase,
} from './use-cases/data-import-rollback.use-case';
import {
    DATA_IMPORT_ANALYSIS_EXPIRED,
    DATA_IMPORT_NOT_FOUND,
} from './use-cases/data-import-status.use-case';
import {
    DATA_IMPORT_WRITE_NOT_READY,
    DataImportWriteStartUseCase,
} from './use-cases/data-import-write-start.use-case';

const IMPORT_ID_PARAM = {
    name: 'importId',
    description: 'Номер загрузки из ответа POST data-import/preview.',
    example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
} as const;

/**
 * Запись загрузки в Битрикс, её откат и список загрузок портала. Работа —
 * в очереди KPI_DATA_IMPORT, ход — WS-событиями data-import:write:* и
 * data-import:rollback:*, состояние — GET data-import/:importId.
 *
 * Все ручки — только с ключом сессии портала, проверка всегда (без режима
 * «только лог»). Запись и откат — своим порталом и от своего имени: guard
 * сверяет domain и requesterUserId тела с ключом. Список (GET) — только
 * своего портала: guard query не читает, domain из query сверяет с порталом
 * ключа DataImportReadProtected; сотрудник на чтении не сверяется.
 */
@ApiTags('Data Import')
@ApiBearerAuth()
@Controller('data-import')
export class DataImportWriteController {
    constructor(
        private readonly list: DataImportListUseCase,
        private readonly writeStart: DataImportWriteStartUseCase,
        private readonly rollbackUseCase: DataImportRollbackUseCase,
        private readonly preflightUseCase: DataImportPreflightUseCase,
    ) {}

    @DataImportReadProtected()
    @Get()
    @ApiOperation({
        summary: 'Загрузки портала',
        description:
            'Все загрузки портала, новые первыми (до 100): кто загрузил и запустил запись, когда, состояние, процент и сколько компаний создано, дописано, пропущено, с ошибкой. Видят все сотрудники портала. Нужен ключ сессии портала (Bearer), он проверяется всегда; загрузки другого портала недоступны (403).',
    })
    @ApiOkResponse({
        type: DataImportListResponseDto,
        description: 'Список загрузок портала.',
    })
    async getList(
        @Query() query: DataImportListQueryDto,
    ): Promise<DataImportListResponseDto> {
        return this.list.execute(query.domain);
    }

    @DataImportReadProtected()
    @Get(':importId/preflight')
    @ApiOperation({
        summary: 'Проверка загрузки перед записью',
        description:
            'Те же замечания, что вернёт запуск записи, но до него: какие колонки пропустятся (поля нет на портале или другого типа), нет шаблона реквизитов, варианты, которых нет в списке. Ничего не ставит в очередь и в Битрикс не пишет — только читает поля портала. Портал не ответил — одно замечание об этом. Видят все сотрудники портала. Нужен ключ сессии портала (Bearer), он проверяется всегда; загрузки другого портала недоступны (403).',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiOkResponse({
        type: DataImportPreflightResponseDto,
        description: 'Замечания проверки перед записью.',
    })
    @ApiNotFoundResponse({
        description: `${DATA_IMPORT_NOT_FOUND} Или: ${DATA_IMPORT_ANALYSIS_EXPIRED}`,
    })
    async getPreflight(
        @Param('importId') importId: string,
        @Query() query: DataImportDomainQueryDto,
    ): Promise<DataImportPreflightResponseDto> {
        return this.preflightUseCase.execute(query.domain, importId);
    }

    @ApiForbiddenResponse({
        description: dataImportForbiddenDescription(
            DATA_IMPORT_START_FORBIDDEN,
        ),
    })
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @Post(':importId/start')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Запустить или продолжить запись загрузки в Битрикс',
        description:
            'После проверки дублей ставит запись в очередь: компании пачками (компания → реквизит «Организация»/«ИП» по ИНН с юр. адресом → контакты), с паузами между пачками и лимитом одновременных загрузок портала. Новые компании распределяются между ответственными поровну; совпавшие с порталом по умолчанию дописываются (только пустые поля; сумма перезаписывается итогом загрузки; ответственный не меняется). Контакту пишутся сумма и конкурент его строки. Каждая созданная сущность помечается меткой загрузки. Повторный вызов продолжает с места остановки, уже записанное пропускается. В ответе — замечания preflight: какие колонки пропустятся. Ход — WS data-import:write:*; итог — в GET data-import/:importId и колокольчике Битрикса запустившего. Запускать может автор загрузки и суперпользователь April (иначе 403). Нужен ключ сессии портала (Bearer), он проверяется всегда; запуск — только от своего имени.',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiBody({
        type: DataImportWriteStartRequestDto,
        description:
            'Портал, кто запускает, ответственные, действия с дублями.',
    })
    @ApiOkResponse({
        type: DataImportWriteStartResponseDto,
        description: 'Запись поставлена в очередь (или уже идёт).',
    })
    @ApiNotFoundResponse({ description: DATA_IMPORT_NOT_FOUND })
    @ApiConflictResponse({ description: DATA_IMPORT_WRITE_NOT_READY })
    async start(
        @Param('importId') importId: string,
        @Body() dto: DataImportWriteStartRequestDto,
    ): Promise<DataImportWriteStartResponseDto> {
        return this.writeStart.execute(importId, dto);
    }

    // Стоит выше @PortalSessionProtected, значит применяется последним:
    // описание 403 с обеими причинами не затирается описанием пометки сессии.
    @ApiForbiddenResponse({
        description: dataImportForbiddenDescription(
            DATA_IMPORT_ROLLBACK_FORBIDDEN,
        ),
    })
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @Post(':importId/rollback')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Откатить загрузку',
        description:
            'Ставит в очередь удаление всего, что создала загрузка: контакты, затем компании (реквизиты удаляются вместе с компанией, оставшиеся — по метке). Удаляются только сущности с меткой этой загрузки. Поля, дописанные в уже существующие компании, и перезаписанную в них сумму откат НЕ возвращает. Откатить может автор загрузки и суперпользователь April (иначе 403); идущую запись сначала нужно остановить (409). Ход — WS data-import:rollback:*. Нужен ключ сессии портала (Bearer), он проверяется всегда; откат — только от своего имени.',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiBody({
        type: DataImportRollbackRequestDto,
        description: 'Портал и кто откатывает.',
    })
    @ApiOkResponse({
        type: DataImportStatusResponseDto,
        description: 'Состояние загрузки после постановки отката в очередь.',
    })
    @ApiNotFoundResponse({ description: DATA_IMPORT_NOT_FOUND })
    @ApiConflictResponse({
        description: 'Идёт запись или запись не запускалась.',
    })
    async rollback(
        @Param('importId') importId: string,
        @Body() dto: DataImportRollbackRequestDto,
    ): Promise<DataImportStatusResponseDto> {
        return this.rollbackUseCase.execute(importId, dto);
    }
}
