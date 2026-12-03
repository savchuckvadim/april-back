import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx/pbx.service';
import { UserNameResolver } from '../../shared/lead-request/user-name.resolver';

/**
 * Имя менеджера звонка для подсказки разметке говорящих: сотрудник строки
 * расшифровки (у автоконвейера — тот, кто звонил). Источник — общий кэш
 * имён сотрудников портала (UserNameResolver: AppCache на домен, час); на
 * промахе он делает один пакетный user.get и кладёт имя в тот же кэш.
 * Разметка зовёт источник, только когда действительно идёт к модели.
 *
 * Нет сотрудника — null без обращений. Ошибка или пустое имя — null и одна
 * строка warn без личных данных: разметка идёт без подсказки.
 *
 * `@Injectable` без bitrix-состояния: инстанс Битрикса берётся
 * PBXService.init(domain) на вызов и живёт только внутри метода.
 */
@Injectable()
export class SpeakerManagerNameService {
    private readonly logger = new Logger(SpeakerManagerNameService.name);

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
            const { bitrix } = await this.pbx.init(domain);
            const names = await this.userNames.resolve(domain, bitrix, [id]);
            const name = names[id]?.trim();
            if (name) return name;
            this.logger.warn(
                `${title}: имени менеджера нет в кэше и в Битриксе — разметка без подсказки`,
            );
        } catch (error) {
            this.logger.warn(
                `${title}: имя менеджера не получено — разметка без подсказки: ${(error as Error).message}`,
            );
        }

        return null;
    }
}
