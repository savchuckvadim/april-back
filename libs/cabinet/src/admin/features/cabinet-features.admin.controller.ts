import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, Role, Roles } from '@lib/auth';
import { CabinetAccessService } from '../../access/cabinet-access.service';
import { requirePortal } from '../../members/cabinet-membership.service';
import { CabinetFeaturesService } from './cabinet-features.service';
import { PortalFeaturesDto } from './dto/features.dto';

/**
 * Вкладка портала «Возможности» в админке April: что нужно каждой
 * возможности приложения и что у портала уже стоит. Только чтение.
 */
@ApiTags('Admin: возможности портала')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/cabinet/portals/:portalId/features')
export class CabinetFeaturesAdminController {
    constructor(
        private readonly access: CabinetAccessService,
        private readonly reader: CabinetFeaturesService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Возможности портала: что нужно и что уже стоит',
        description:
            'Части приложения (отдел продаж, отдел сервиса) и возможности каждой: какие нужны виджеты, настройки, поля и списки, что из этого стоит, где это ставится сегодня и сколько людей получает рассылки. Состояние считается по базе, как шаги подключения; в Битрикс24 не обращается, ничего не ставит и не включает.',
    })
    @ApiParam({
        name: 'portalId',
        description: 'ID портала.',
        type: Number,
        example: 12,
    })
    @ApiOkResponse({
        type: PortalFeaturesDto,
        description: 'Части приложения и их возможности.',
    })
    @ApiNotFoundResponse({ description: 'Портала с таким ID нет.' })
    async features(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
    ): Promise<PortalFeaturesDto> {
        const ctx = await this.access.resolve(user, BigInt(portalId));
        return this.reader.read(requirePortal(ctx));
    }
}
