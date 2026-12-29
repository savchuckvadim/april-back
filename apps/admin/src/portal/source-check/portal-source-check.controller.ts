import {
    Controller,
    HttpCode,
    Param,
    ParseIntPipe,
    Post,
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { Role, Roles } from '@lib/auth';
import { PortalSourceCheckDto } from './dto/portal-source-check.dto';
import { PortalSourceCheckService } from './portal-source-check.service';

/** Сверка карты портала Laravel со своей сборкой — перед сменой источника. */
@ApiTags('Admin Portal')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/portal-source-check')
export class PortalSourceCheckController {
    constructor(private readonly service: PortalSourceCheckService) {}

    @Post()
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сверить карты всех порталов',
        description:
            'По каждому порталу сравнивает слепок Laravel со своей сборкой из базы: номера полей, стадий, смарт-процессов, списков и вебхук. Порталы идут по очереди, несколько секунд на каждый. Ничего не меняет.',
    })
    @ApiOkResponse({
        type: [PortalSourceCheckDto],
        description: 'Итог по каждому порталу.',
    })
    checkAll(): Promise<PortalSourceCheckDto[]> {
        return this.service.checkAll();
    }

    @Post(':portalId')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сверить карту одного портала',
        description:
            'Сравнивает слепок Laravel со своей сборкой из базы и говорит, можно ли переводить портал (настройка portal_source). Ничего не меняет.',
    })
    @ApiParam({ name: 'portalId', description: 'ID портала.', example: 12 })
    @ApiOkResponse({
        type: PortalSourceCheckDto,
        description: 'Итог сверки.',
    })
    @ApiNotFoundResponse({ description: 'Портал не найден или без домена.' })
    checkOne(
        @Param('portalId', ParseIntPipe) portalId: number,
    ): Promise<PortalSourceCheckDto> {
        return this.service.checkOne(portalId);
    }
}
