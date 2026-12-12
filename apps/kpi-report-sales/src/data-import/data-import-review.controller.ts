import { Controller, Get, Param, Query } from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { DataImportColumnsResponseDto } from './dto/data-import-columns.dto';
import { DataImportEmployeesResponseDto } from './dto/data-import-employees.dto';
import { DataImportDomainQueryDto } from './dto/data-import-request.dto';
import { DataImportReadProtected } from './services/data-import-read-protected.decorator';
import { DataImportColumnsUseCase } from './use-cases/data-import-columns.use-case';
import { DataImportEmployeesUseCase } from './use-cases/data-import-employees.use-case';
import { DATA_IMPORT_PREVIEW_UNAVAILABLE } from './use-cases/data-import-saved-preview.use-case';
import { DATA_IMPORT_NOT_FOUND } from './use-cases/data-import-status.use-case';

const IMPORT_ID_PARAM = {
    name: 'importId',
    description: 'Номер загрузки из ответа POST data-import/preview.',
    example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
} as const;

/**
 * Подсказки к загрузке перед записью: куда запишется каждая колонка файла
 * и кого можно назначить ответственным. Обе ручки только читают Битрикс.
 *
 * Чтение — только своим порталом: guard query не читает, domain из query
 * сверяет с порталом ключа DataImportReadProtected; сотрудник на чтении не
 * сверяется («Смотреть как…» открыт). Контроллер регистрируется раньше
 * DataImportSessionController: иначе GET data-import/employees поймал бы
 * маршрут GET data-import/:importId.
 */
@ApiTags('Data Import')
@ApiBearerAuth()
@Controller('data-import')
export class DataImportReviewController {
    constructor(
        private readonly columns: DataImportColumnsUseCase,
        private readonly employees: DataImportEmployeesUseCase,
    ) {}

    @DataImportReadProtected()
    @Get('employees')
    @ApiOperation({
        summary: 'Сотрудники портала — кого назначить ответственным',
        description:
            'Все активные сотрудники портала с должностью и отделами, по алфавиту: руководители и сам пользователь тоже (не только отделы продаж). Нужны для выбора ответственных за новые компании при записи. Список кэшируется на 10 минут. В Битрикс только читает. Нужен ключ сессии портала (Bearer), он проверяется всегда; сотрудники другого портала недоступны (403).',
    })
    @ApiOkResponse({
        type: DataImportEmployeesResponseDto,
        description: 'Активные сотрудники портала.',
    })
    async getEmployees(
        @Query() query: DataImportDomainQueryDto,
    ): Promise<DataImportEmployeesResponseDto> {
        return this.employees.execute(query.domain);
    }

    @DataImportReadProtected()
    @Get(':importId/columns')
    @ApiOperation({
        summary: 'Колонки файла и куда они запишутся',
        description:
            'Каждая колонка файла напротив того, куда её значения попадут в Битриксе: компания, контакт или реквизит; у полей компании портала — название и UF-имя поля (для ссылки на его настройки). И что будет с колонкой: запишем; пропустим — подходящего поля на портале нет (поставить или сопоставить поле можно в настройках портала, «Импорт данных»); колонку не распознали; колонка пустая во всех строках. Считается по сохранённому разбору файла и живым полям компании портала (crm.company.fields) — та же карта полей, что у проверки перед записью. В Битрикс не пишет. Портал не ответил — поля компании помечены «не проверены» (portalChecked = false). Разбор файла хранится 7 дней — после этого 404. Видят все сотрудники портала. Нужен ключ сессии портала (Bearer), он проверяется всегда; загрузки другого портала недоступны (403).',
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiOkResponse({
        type: DataImportColumnsResponseDto,
        description: 'Колонки файла и куда они запишутся.',
    })
    @ApiNotFoundResponse({
        description: `${DATA_IMPORT_NOT_FOUND} Или: ${DATA_IMPORT_PREVIEW_UNAVAILABLE}`,
    })
    async getColumns(
        @Param('importId') importId: string,
        @Query() query: DataImportDomainQueryDto,
    ): Promise<DataImportColumnsResponseDto> {
        return this.columns.execute(query.domain, importId);
    }
}
