import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import {
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiQuery,
    ApiTags,
} from '@nestjs/swagger';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { DealStagesResponseDto } from '../dto/deal-stage.dto';
import { DealStagesService } from '../services/deal-stages.service';

/**
 * Живые стадии воронки сделок портала — список выбора для настроек со
 * стадией (`pick: 'bitrix-deal-stages'`).
 *
 * Нужна там, где стадию нельзя назвать кодом из канона portal-lib: владелец
 * завёл её на портале руками, и код ей сгенерировал Битрикс
 * (gsr: «Прозвон» = `C97:UC_YJOC8K`). Такие стадии адресуются только
 * настройкой портала с готовым идентификатором.
 */
@ApiTags('Admin Portal Deal Stages')
@Controller('admin/portal/:portalId/deal-stages')
export class DealStagesController {
    constructor(private readonly service: DealStagesService) {}

    @Get()
    @ApiOperation({
        summary: 'Живые стадии воронки сделок портала',
        description:
            'Состав и названия стадий читаются из Битрикса, код стадии — ' +
            'из нашего слепка портала. `code: null` означает, что стадии ' +
            'нет в каноне portal-lib: её завёл владелец портала руками, и ' +
            'указать её можно только настройкой — ради таких стадий ручка ' +
            'и сделана. Значение `id` возвращается в том же виде, в каком ' +
            'его принимает запись в сделку, поэтому его кладут в настройку ' +
            'как есть.',
    })
    @ApiParam({
        name: 'portalId',
        description: 'Идентификатор портала (наша БД).',
        type: Number,
        example: 5,
    })
    @ApiQuery({
        name: 'category',
        required: false,
        description:
            'Код воронки сделок в каноне portal-lib. По умолчанию — ' +
            '«ОП Основная» (`sales_base`): настройки со стадией сейчас все ' +
            'про неё.',
        enum: PbxDealCategoryCodeEnum,
        example: PbxDealCategoryCodeEnum.sales_base,
    })
    @ApiOkResponse({ type: DealStagesResponseDto })
    async list(
        @Param('portalId', ParseIntPipe) portalId: number,
        @Query('category') category?: PbxDealCategoryCodeEnum,
    ): Promise<DealStagesResponseDto> {
        return this.service.list(
            portalId,
            category ?? PbxDealCategoryCodeEnum.sales_base,
        );
    }
}
