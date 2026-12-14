import {
    BadRequestException,
    Controller,
    HttpCode,
    Param,
    ParseIntPipe,
    Post,
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, Role, Roles } from '@lib/auth';
import { CabinetAccessService } from '../../access/cabinet-access.service';
import { portalRefOf } from '../../controllers/cabinet-portal-ref.util';
import { WebhookCheckDto } from '../../dto/portal-webhook-check.dto';
import { PortalWebhookCheckService } from './portal-webhook-check.service';

/** Проверка вебхука портала (nestKey) из админки April. */
@ApiTags('Admin: кабинет клиента')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/cabinet/portals/:portalId/webhook-check')
export class PortalWebhookCheckAdminController {
    constructor(
        private readonly access: CabinetAccessService,
        private readonly webhook: PortalWebhookCheckService,
    ) {}

    @Post()
    @HttpCode(200)
    @ApiOperation({
        summary: 'Проверить вебхук портала',
        description:
            'Вебхук из nestKey: задан ли, принимает ли его Битрикс24 (пробный profile), чей он и совпадает ли с ключом из Laravel. Ничего не меняет.',
    })
    @ApiParam({ name: 'portalId', description: 'ID портала.', example: 12 })
    @ApiOkResponse({ type: WebhookCheckDto, description: 'Итог проверки.' })
    async check(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
    ): Promise<WebhookCheckDto> {
        const { domain } = portalRefOf(
            await this.access.resolve(user, BigInt(portalId)),
        );
        if (!domain) {
            throw new BadRequestException(
                'У портала не указан домен Битрикс24',
            );
        }
        return this.webhook.check({ portalId, domain });
    }
}
