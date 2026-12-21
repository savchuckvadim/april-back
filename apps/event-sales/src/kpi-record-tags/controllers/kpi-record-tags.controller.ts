import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadGatewayResponse,
    ApiBadRequestResponse,
    ApiBody,
    ApiConflictResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiServiceUnavailableResponse,
    ApiTags,
    ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import {
    KpiRecordTagsSaveDto,
    KpiRecordTagsTargetDto,
} from '../dto/kpi-record-tags-request.dto';
import {
    KpiRecordTagsOptionsResponseDto,
    KpiRecordTagsSaveResponseDto,
} from '../dto/kpi-record-tags-response.dto';
import { KpiRecordTagsOptionsUseCase } from '../use-cases/kpi-record-tags-options.use-case';
import { KpiRecordTagsSaveUseCase } from '../use-cases/kpi-record-tags-save.use-case';

/**
 * «Изменить признаки» уже отправленного отчёта: признаки события и
 * источник продажи записи «ОП KPI» и её пары в «ОП История». Личность —
 * только из сессии портала (enforce): права зависят от того, кто правит.
 */
@ApiTags('Event Sales KPI Record Tags')
@Controller('event-sales/kpi-record/tags')
export class KpiRecordTagsController {
    constructor(
        private readonly optionsUseCase: KpiRecordTagsOptionsUseCase,
        private readonly saveUseCase: KpiRecordTagsSaveUseCase,
    ) {}

    @Post('options')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true })
    @ApiOperation({
        summary: 'Варианты правки признаков записи',
        description:
            'По строке «Истории» (или записи KPI) находит событие и отдаёт, ' +
            'что можно отметить: признаки каталога, подходящие типу события, ' +
            'и — у записи «Продажа» — источники продажи; что отмечено сейчас, ' +
            'автоматические признаки, право правящего и срок правки. Ничего ' +
            'не меняет.',
    })
    @ApiBody({
        type: KpiRecordTagsTargetDto,
        description: 'Портал, кто правит и какая строка.',
    })
    @ApiOkResponse({
        type: KpiRecordTagsOptionsResponseDto,
        description:
            'Варианты правки; editable=false и reason — когда правка закрыта.',
    })
    @ApiNotFoundResponse({ description: 'Строки нет — возможно, её удалили.' })
    @ApiServiceUnavailableResponse({
        description:
            'Запись или её строку KPI не удалось прочитать в Битриксе — ' +
            'повторите позже.',
    })
    options(
        @Body() dto: KpiRecordTagsTargetDto,
    ): Promise<KpiRecordTagsOptionsResponseDto> {
        return this.optionsUseCase.options(dto);
    }

    @Post('save')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @ApiOperation({
        summary: 'Сохранить признаки записи',
        description:
            'Переписывает признаки записи «ОП KPI», её пары в «ОП История» и ' +
            'копий уникальных презентаций (каждая строка — целиком, KPI ' +
            'первой). Автоматические признаки и коды вне каталога остаются. ' +
            'У «Продажи» смена источника пишется и в поле основной сделки. ' +
            'Хранилище показателей обновляется сразу, правка — в журнал. ' +
            'Менеджер — свои записи 3 дня, руководитель — записи подчинённых ' +
            'всегда, суперпользователь — все; в режиме «Смотреть как…» ' +
            'закрыто.',
    })
    @ApiBody({
        type: KpiRecordTagsSaveDto,
        description: 'Строка, отмеченные варианты и отметки при открытии.',
    })
    @ApiOkResponse({
        type: KpiRecordTagsSaveResponseDto,
        description:
            'Записано: итог по каждой строке, хранилище, сделка и подсказка.',
    })
    @ApiBadRequestResponse({
        description:
            'Правка неприменима: план, копия уникальной презентации или ' +
            'снят последний источник продажи, когда он обязателен.',
    })
    @ApiNotFoundResponse({ description: 'Строки или записи KPI нет.' })
    @ApiConflictResponse({
        description:
            'Признаки изменил кто-то другой (откройте заново) или строку ' +
            'сейчас пишут / замок строки потерян во время записи (повторите).',
    })
    @ApiServiceUnavailableResponse({
        description:
            'Запись или её строку KPI не удалось прочитать в Битриксе — ' +
            'ничего не изменено, повторите позже.',
    })
    @ApiUnprocessableEntityResponse({
        description: 'В списке KPI нет поля «Признаки события».',
    })
    @ApiBadGatewayResponse({
        description: 'Битрикс не принял запись KPI — ничего не изменено.',
    })
    save(
        @Body() dto: KpiRecordTagsSaveDto,
    ): Promise<KpiRecordTagsSaveResponseDto> {
        return this.saveUseCase.save(dto);
    }
}
