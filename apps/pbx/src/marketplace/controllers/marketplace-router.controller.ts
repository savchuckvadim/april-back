import {
    Controller,
    Get,
    HttpStatus,
    Param,
    Post,
    Req,
    Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import {
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { MarketplaceRouterService } from '../services/marketplace-router.service';
import {
    MarketplaceHookResultDto,
    MarketplaceRouteResultDto,
} from '../dto/marketplace-router.dto';
import { BitrixInstallRequestSource } from '../lib/parse-install-params.util';
import { MARKETPLACE_WIDGET_CODES } from '../config/marketplace-manifest';

/**
 * Маршрутизация открытий из Битрикса на фронт.
 *
 * Обработчик приложения в карточке Битрикс24 — этот стабильный URL бэка,
 * целевой адрес кабинета — env MARKETPLACE_APP_REDIRECT_URL. Битрикс
 * открывает iframe по POST; GET-варианты — на случай обновления страницы
 * пользователем внутри iframe.
 *
 * placement/:code — ПРЕЖНИЕ привязки виджетов (:code — код виджета из
 * каталога, MARKETPLACE_WIDGET_CODES). Новые регистрируются сразу на адрес
 * фронта: после перехода с этого домена на фронт Битрикс фрейму не отвечает
 * (widgetHandlerUrl, @lib/marketplace-core). Здесь они получают страницу
 * «вкладку нужно обновить»; неизвестный код — рассинхрон с каталогом
 * (warning в лог + redirect в кабинет с reason).
 */
const PLACEMENT_CODE_API_PARAM = {
    name: 'code',
    description:
        'Код виджета из каталога (прежние привязки всех мест встройки виджета ходят на этот код)',
    enum: [...MARKETPLACE_WIDGET_CODES],
    example: MARKETPLACE_WIDGET_CODES[0],
} as const;
@ApiTags('Bitrix Marketplace Router')
@Controller('bitrix-marketplace')
export class MarketplaceRouterController {
    constructor(private readonly routerService: MarketplaceRouterService) {}

    @ApiOperation({
        summary:
            'Открытие основного приложения (левое меню Битрикса) → redirect на кабинет фронта',
    })
    @ApiOkResponse({
        description:
            'Переход (302) в кабинет; запрос не прошёл проверку — страница с причиной (200)',
        type: MarketplaceRouteResultDto,
    })
    @Post('app')
    async openApp(@Req() req: Request, @Res() res: Response) {
        return this.redirect(
            res,
            await this.routerService.handleAppOpen(
                this.body(req),
                this.query(req),
            ),
        );
    }

    @ApiOperation({ summary: 'GET-вариант открытия основного приложения' })
    @ApiOkResponse({
        description:
            'Переход (302) в кабинет; запрос не прошёл проверку — страница с причиной (200)',
        type: MarketplaceRouteResultDto,
    })
    @Get('app')
    async openAppGet(@Req() req: Request, @Res() res: Response) {
        return this.redirect(
            res,
            await this.routerService.handleAppOpen(
                this.body(req),
                this.query(req),
            ),
        );
    }

    @ApiOperation({
        summary:
            'Открытие виджета по прежней привязке → страница «вкладку нужно обновить» (новые привязки ведут прямо на фронт)',
    })
    @ApiParam(PLACEMENT_CODE_API_PARAM)
    @ApiOkResponse({
        description:
            'HTML-страница с пояснением; для неизвестного кода — redirect (302) в кабинет',
        type: MarketplaceRouteResultDto,
    })
    @Post('placement/:code')
    async openPlacement(
        @Param('code') code: string,
        @Req() req: Request,
        @Res() res: Response,
    ) {
        return this.redirect(
            res,
            await this.routerService.handlePlacementOpen(
                code,
                this.body(req),
                this.query(req),
            ),
        );
    }

    @ApiOperation({ summary: 'GET-вариант открытия по прежней привязке' })
    @ApiParam(PLACEMENT_CODE_API_PARAM)
    @ApiOkResponse({
        description:
            'HTML-страница с пояснением; для неизвестного кода — redirect (302) в кабинет',
        type: MarketplaceRouteResultDto,
    })
    @Get('placement/:code')
    async openPlacementGet(
        @Param('code') code: string,
        @Req() req: Request,
        @Res() res: Response,
    ) {
        return this.redirect(
            res,
            await this.routerService.handlePlacementOpen(
                code,
                this.body(req),
                this.query(req),
            ),
        );
    }

    @ApiOperation({
        summary:
            'Хук из универсальных списков (и прочих механик Битрикса) — приёмник-заглушка',
    })
    @ApiOkResponse({
        description: 'Хук принят',
        type: MarketplaceHookResultDto,
    })
    @Post('hook/list/:code')
    listHook(
        @Param('code') code: string,
        @Req() req: Request,
    ): MarketplaceHookResultDto {
        return this.routerService.handleListHook(
            code,
            this.body(req),
            this.query(req),
        );
    }

    @ApiOperation({
        summary: 'GET/HEAD-вариант хука (валидаторы и GET-вызовы Битрикса)',
    })
    @ApiOkResponse({
        description: 'Хук принят',
        type: MarketplaceHookResultDto,
    })
    @Get('hook/list/:code')
    listHookGet(
        @Param('code') code: string,
        @Req() req: Request,
    ): MarketplaceHookResultDto {
        return this.routerService.handleListHook(
            code,
            undefined,
            this.query(req),
        );
    }

    private redirect(res: Response, result: MarketplaceRouteResultDto) {
        // Отказ или прежняя привязка виджета — same-origin страница с
        // причиной вместо 302.
        if (result.stubHtml) {
            return res
                .status(HttpStatus.OK)
                .type('text/html; charset=utf-8')
                .send(result.stubHtml);
        }
        return res.redirect(HttpStatus.FOUND, result.redirectUrl);
    }

    private body(req: Request): BitrixInstallRequestSource {
        return req.body && typeof req.body === 'object'
            ? (req.body as Record<string, unknown>)
            : undefined;
    }

    private query(req: Request): BitrixInstallRequestSource {
        return req.query && typeof req.query === 'object'
            ? (req.query as Record<string, unknown>)
            : undefined;
    }
}
