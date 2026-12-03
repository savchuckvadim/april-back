import {
    Body,
    Controller,
    HttpCode,
    Post,
    SetMetadata,
    UseGuards,
} from '@nestjs/common';
import {
    ApiBody,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiSecurity,
    ApiTags,
} from '@nestjs/swagger';
import {
    APRIL_INTERNAL_KEY_PROTECTED,
    APRIL_INTERNAL_KEY_SECURITY,
} from '@lib/core/internal-key';
import {
    BitrixMethodDto,
    BitrixMethodResponseDto,
} from '../dto/bitrix-method.dto';
import { BITRIX_HELPER_KEY_FORBIDDEN_DESCRIPTION } from '../guards/bitrix-helper-key.const';
import { BitrixHelperKeyGuard } from '../guards/bitrix-helper-key.guard';
import { BitrixMethodUseCase } from '../use-cases/bitrix-method.use-case';

/**
 * Строгий служебный ключ — на весь контроллер: новая ручка здесь закрыта
 * сразу. Общий `@InternalKeyProtected()` не годится: в режиме report он
 * пропускает запрос без ключа.
 */
@ApiTags('KonstructorBitrixHelper')
@Controller('helper/bitrix')
@SetMetadata(APRIL_INTERNAL_KEY_PROTECTED, true)
@UseGuards(BitrixHelperKeyGuard)
@ApiSecurity(APRIL_INTERNAL_KEY_SECURITY)
@ApiForbiddenResponse({ description: BITRIX_HELPER_KEY_FORBIDDEN_DESCRIPTION })
export class BitrixHelperController {
    constructor(private readonly useCase: BitrixMethodUseCase) {}

    @Post('method')
    @HttpCode(200)
    @ApiOperation({
        summary:
            'Вызвать REST-метод Bitrix24 от имени портала — только со служебным ключом (разработка легаси-фронта)',
        description:
            'Прокси одного REST-вызова Bitrix24 для разработки легаси-фронта конструктора: вне iframe Bitrix у фронта нет `BX24.callMethod`, и те же (method, params) он шлёт сюда, а бэк авторизуется на портале через PBXService (вебхук или OAuth маркетплейса). ' +
            'Ручка выполняет любой метод, включая запись и удаление, поэтому отвечает только на запрос со служебным ключом April в заголовке `x-april-internal-key` (переменная окружения APRIL_INTERNAL_API_KEY). ' +
            'Если ключ на сервере не задан, ручка закрыта для всех (403); режим APRIL_INTERNAL_GUARD_MODE на неё не действует — off и report её не открывают. ' +
            'Боевые фронты и роботы Битрикса ручку не вызывают. Замена `helper/bitrix/method` старой сборки back.april-app.ru.',
    })
    @ApiBody({
        type: BitrixMethodDto,
        description: 'Домен портала, имя REST-метода и его параметры.',
    })
    @ApiOkResponse({
        type: BitrixMethodResponseDto,
        description:
            'Поле `result` из ответа Bitrix — как `answer.result` у `BX24.callMethod`.',
    })
    async callMethod(
        @Body() body: BitrixMethodDto,
    ): Promise<BitrixMethodResponseDto> {
        return await this.useCase.execute(body);
    }
}
