import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Put,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { CabinetAccess, CabinetCtx } from '../access/cabinet-access.decorator';
import { CabinetContext } from '../domain/cabinet-context';
import {
    PortalKeysStateDto,
    SavePortalKeysDto,
} from '../dto/cabinet-portal-keys.dto';
import {
    CabinetPortalKeysService,
    PortalKeysTarget,
} from '../portals/cabinet-portal-keys.service';
import { portalRefOf } from './cabinet-portal-ref.util';

const PORTAL_PARAM = {
    name: 'portalId',
    description: 'ID портала.',
    example: 12,
};

/**
 * Ключи портала для владельца кабинета (во фрейме Битрикс24): вебхук и
 * ключ VibeCode. Остальные настройки пока делает April в админке.
 */
@ApiTags('Кабинет клиента: ключи портала')
@Controller('cabinet/portals/:portalId/keys')
export class CabinetPortalKeysController {
    constructor(private readonly keys: CabinetPortalKeysService) {}

    @Get()
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Ключи портала',
        description:
            'Заданы ли вебхук и ключ VibeCode (сами значения не отдаются).',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({
        type: PortalKeysStateDto,
        description:
            'Заданы ли вебхук и ключ VibeCode, плюс вебхук со скрытым кодом.',
    })
    state(@CabinetCtx() ctx: CabinetContext): Promise<PortalKeysStateDto> {
        return this.keys.state(targetOf(ctx));
    }

    @Put()
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Сохранить ключи портала',
        description:
            'Вебхук проверяется пробным вызовом в Битрикс24 и должен вести на этот портал. Пустое поле не меняет сохранённое значение.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiBody({ type: SavePortalKeysDto, description: 'Новые ключи.' })
    @ApiOkResponse({
        type: PortalKeysStateDto,
        description: 'Состояние после сохранения.',
    })
    @ApiBadRequestResponse({
        description:
            'Нечего сохранять, вебхук неверный или не принят Битрикс24.',
    })
    save(
        @CabinetCtx() ctx: CabinetContext,
        @Body() dto: SavePortalKeysDto,
    ): Promise<PortalKeysStateDto> {
        return this.keys.save(targetOf(ctx), dto);
    }
}

function targetOf(ctx: CabinetContext): PortalKeysTarget {
    const { domain } = portalRefOf(ctx);
    if (!ctx.portal || !domain) {
        throw new BadRequestException('У портала не указан домен Битрикс24');
    }
    return { portalId: Number(ctx.portal.id), domain };
}
