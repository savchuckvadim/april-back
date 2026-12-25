import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
    BX_DEPARTMENT_STRUCTURE_REQUESTED_EVENT,
    type BxDepartmentStructureRequestedEvent,
} from '@lib/bx-department';
import { REPORT_DAY_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import { DAY_STORE_LOG_TAG } from '../constants/day-store.const';
import { DAY_STORE_TOP_UP_KIND } from '../lib/day-store-top-up-trust.util';
import { DAY_STORE_TOP_UP_TRIGGER } from '../metrics';
import { DayStoreModeReader } from '../services/day-store-mode.reader';
import { DayStoreTopUpRegistry } from '../services/day-store-top-up-registry.service';

/**
 * Дочитка записей при открытии приложения (решение владельца 22.12.2026):
 * первым запросом после старта фронт kpi-sales просит структуру отделов, а
 * отчёт придёт следом — к этому моменту свежие записи уже дочитываются.
 * Работает только при режиме портала `on`; дочитка идёт через общий реестр
 * полётов БЕЗ ожидания (ответ структуры не замедляется), её ошибка ничего не
 * ломает, не чаще раза в 5 минут — это держит сама дочитка (троттлинг).
 * Без bitrix-состояния.
 */
@Injectable()
export class DayStoreAppOpenListener {
    private readonly logger = new Logger(DayStoreAppOpenListener.name);

    constructor(
        private readonly modes: DayStoreModeReader,
        private readonly registry: DayStoreTopUpRegistry,
    ) {}

    @OnEvent(BX_DEPARTMENT_STRUCTURE_REQUESTED_EVENT, { async: true })
    async onStructureRequested(
        event: BxDepartmentStructureRequestedEvent,
    ): Promise<void> {
        try {
            if (
                (await this.modes.mode(event.domain)) !==
                REPORT_DAY_STORE_MODE.on
            ) {
                return;
            }
            void this.registry
                .of(DAY_STORE_TOP_UP_KIND.events)
                .start(event.domain, DAY_STORE_TOP_UP_TRIGGER.entry);
        } catch (error) {
            this.logger.warn(
                `${DAY_STORE_LOG_TAG} ${event.domain}: дочитка при открытии не запущена — ${(error as Error).message}`,
            );
        }
    }
}
