import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx/pbx.service';
import { getErrorDetails } from '@/shared';
import { UserNameResolver } from '../../shared/lead-request/user-name.resolver';

/**
 * Не имя человека: Битрикс без имени и фамилии отдаёт LOGIN — часто это
 * почта или логин с цифрами. Такое в подсказку не идёт.
 */
const NOT_PERSON_NAME = /[@\p{N}]/u;

/**
 * Имя менеджера звонка для подсказки разметке говорящих: сотрудник строки
 * расшифровки (у автоконвейера — тот, кто звонил). Источник — общий кэш
 * имён сотрудников портала (UserNameResolver: AppCache на домен, час).
 * Сначала только кэш — без инстанса Битрикса; промах — инстанс портала и
 * один пакетный user.get, имя ложится в тот же кэш. Разметка зовёт
 * источник, только когда действительно идёт к модели, и ждёт его не
 * дольше своего срока (SPEAKER_LABELS_HINT_DEADLINE_MS).
 *
 * Нет сотрудника — null без обращений. Вместо имени логин-почта или
 * цифры — null молча (это не сбой). Ошибка или пустое имя — null и одна
 * строка warn без личных данных: разметка идёт без подсказки.
 *
 * `@Injectable` без bitrix-состояния: инстанс Битрикса берётся
 * PBXService.init(domain) на вызов и живёт только внутри метода.
 */
@Injectable()
export class SpeakerLabelsManagerNameService {
    private readonly logger = new Logger(SpeakerLabelsManagerNameService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly userNames: UserNameResolver,
    ) {}

    async managerNameOf(
        domain: string,
        userId: string | null,
    ): Promise<string | null> {
        const id = Number(userId);
        if (!userId || !Number.isInteger(id) || id <= 0) return null;
        const title = `Подсказка разметки говорящих (${domain})`;
        try {
            const name = (
                (await this.userNames.peekCached(domain, id)) ??
                (await this.fetchName(domain, id))
            )?.trim();
            if (name) return NOT_PERSON_NAME.test(name) ? null : name;
            this.logger.warn(
                `${title}: имени менеджера нет в кэше и в Битриксе — разметка без подсказки`,
            );
        } catch (error) {
            const { message } = getErrorDetails(error);
            this.logger.warn(
                `${title}: имя менеджера не получено — разметка без подсказки: ${message}`,
            );
        }

        return null;
    }

    /** Промах кэша: инстанс портала на вызов и один пакетный user.get. */
    private async fetchName(
        domain: string,
        id: number,
    ): Promise<string | undefined> {
        const { bitrix } = await this.pbx.init(domain);
        const names = await this.userNames.resolve(domain, bitrix, [id]);

        return names[id];
    }
}
