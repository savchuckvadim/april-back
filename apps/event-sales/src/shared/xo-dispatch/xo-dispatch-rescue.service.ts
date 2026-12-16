import { Injectable, Logger } from '@nestjs/common';
import dayjs, { Dayjs } from 'dayjs';
import { PBXService } from '@/modules/pbx';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { ETimeZone, parsePortalInput } from '@lib/shared/lib/date';
import { ColdHookSilinceEndpointV2Service } from '../../cold-hook-v2/services/silence/cold-hook-silince-endpoint.service';
import {
    EnumColdCallEntityType,
    EnumColdCallIsTmc,
} from '../../cold-hook-v2/dto/cold.dto';
import { resolveColdCallData } from '../../cold-hook-v2/lib/cold-call-intent';
import {
    XoRescueCandidateReader,
    XoRescueEntityType,
    XoRescueRow,
} from './xo-rescue-candidate.reader';
import {
    decideXoRescue,
    XO_RESCUE_REASON_TEXT,
    XoRescueReason,
    XoRescueThresholds,
} from './xo-rescue.decision';
import {
    PortalWorkingHoursService,
    workingHoursAgo,
} from '@lib/portal-working-hours';
import { XoLaunchRegistryService } from './launch/xo-launch-registry.service';
import { XoBusyRecord, xoLaunchEntityKey } from './launch/xo-launch.rule';
import { XoDispatchMarkers } from './xo-dispatch-marker.model';
import { XoBusyMode } from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-xo-event.enum';

/** Настройки прогона (из админки, на домен). */
export interface XoRescueOptions {
    /** Максимум элементов за тик — защита от лавины после простоя. */
    maxPerRun: number;
    /** Через сколько минут «взятый в очередь» считается недоехавшим. */
    resendAfterMinutes: number;
    /** Метки старше — не досылать (старый сбой, ХО могли отработать). */
    markerMaxAgeHours: number;
    /**
     * «Учитывать метки начиная с» (ДД.ММ.ГГГГ ЧЧ:ММ по времени портала);
     * пусто — без нижней даты. Метки раньше — до включения подстраховки,
     * их не досылаем никогда: так она не тронет уже назначенные ХО.
     */
    markerSince: string;
    /** Включён ли ВТОРОЙ способ поиска — по дате звонка. */
    orphanEnabled: boolean;
    /** Глубина окна поиска по дате звонка, часов. */
    orphanLookbackHours: number;
    /**
     * Режим «холостого хода» для второго способа: кандидатов находим и
     * пишем в лог, но НЕ досылаем. Нужен, чтобы посмотреть на реальных
     * данных, кого бы он забрал, прежде чем включать по-настоящему.
     */
    orphanDryRun: boolean;
    /**
     * Отсчитывать окно по рабочему календарю портала, а не по календарным
     * часам: выходные и праздники его не «съедают».
     */
    orphanWorkingDays: boolean;
}

export interface XoRescueRunResult {
    /** Досланных по метке робота. */
    byMarker: number;
    /** Досланных по дате звонка. */
    byPlanDate: number;
    /** Найденных вторым способом в режиме холостого хода. */
    orphanDryRun: number;
    /** Пропущено с разбивкой по причине — чтобы лог объяснял сам себя. */
    skipped: Partial<Record<XoRescueReason, number>>;
    warnings: string[];
}

/**
 * Разница часов портала и сервера: метка «взято в очередь» пишется БП по
 * времени портала, приём — нашим сервером. Запас только для `skip` и
 * `assign` — они захвата не дают; `take` сопоставляется без запаса.
 */
const BUSY_RECORD_CLOCK_SKEW_MS = 10 * 60_000;

/**
 * Режим из реестра — только если запись от ЭТОГО запуска:
 *  - принята не раньше метки «взято в очередь» (для `take` — строго, без
 *    запаса на часы: запуск A с take в 10:00, перезапуск B с skip в 10:05,
 *    вебхук B потерян — запись A не должна сойти за B);
 *  - новее отметки «отправлен», если та есть: запись старше неё — от уже
 *    отработавшего запуска.
 * Без метки «взято в очередь» (досылка по дате звонка) запись не
 * используется: сопоставить её с запуском не с чем.
 */
export const busyOfThisLaunch = (
    record: XoBusyRecord | null,
    markers: Pick<XoDispatchMarkers, 'queuedAt' | 'sentAt'>,
): XoBusyMode | null => {
    const { queuedAt, sentAt } = markers;
    if (!record || !queuedAt) return null;
    if (sentAt && record.acceptedAt < sentAt.valueOf()) return null;
    const skew = record.busy === 'take' ? 0 : BUSY_RECORD_CLOCK_SKEW_MS;
    return record.acceptedAt >= queuedAt.valueOf() - skew ? record.busy : null;
};

/** Пустой результат — он же основа для накопления. */
const emptyResult = (): XoRescueRunResult => ({
    byMarker: 0,
    byPlanDate: 0,
    orphanDryRun: 0,
    skipped: {},
    warnings: [],
});

/**
 * Подстраховка холодного обзвона по КОМПАНИЯМ и СДЕЛКАМ.
 *
 * Зачем: хук «холодный звонок» может упасть (сеть, рестарт, ошибка
 * портала), и тогда клиент остаётся без работы молча — ни сделки, ни
 * задачи, ни следа в логах бизнеса. У лидов эту дыру закрывает очередь ХО
 * (стадия лида видна глазами), у компаний и сделок стадии-очереди нет.
 *
 * Два независимых способа найти потерянное — подробности в
 * {@link decideXoRescue}; здесь только оркестрация: прочитать кандидатов,
 * спросить решение, дослать хук, отметить отправку.
 *
 * @Injectable, но инстанс Битрикса в поля НЕ кладём — только PBXService
 * (CLAUDE.md: иначе race condition между порталами).
 */
/** Столько досылок за один тик — уже не единичный сбой, а событие для владельца. */
export const XO_RESCUE_MASS_ALERT = 10;

@Injectable()
export class XoDispatchRescueService {
    private readonly logger = new Logger(XoDispatchRescueService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly coldHook: ColdHookSilinceEndpointV2Service,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly launches: XoLaunchRegistryService,
    ) {}

    async runForDomain(
        domain: string,
        options: XoRescueOptions,
    ): Promise<XoRescueRunResult> {
        const result = emptyResult();
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
        const timezone = portal.getTimezone();
        const thresholds = await this.thresholds(domain, timezone, options);

        // Бюджет ОБЩИЙ на компании и сделки: лимит из админки означает
        // «столько звонков за тик», а не «столько на каждую сущность».
        let budget = Math.max(1, options.maxPerRun);

        for (const entityType of ['company', 'deal'] as XoRescueEntityType[]) {
            if (budget <= 0) break;
            budget -= await this.runEntity(
                domain,
                bitrix,
                portal,
                timezone,
                entityType,
                thresholds,
                options,
                budget,
                result,
            );
        }

        if (result.byMarker >= XO_RESCUE_MASS_ALERT) {
            this.logger.warn(
                `[xo-rescue] ${domain}: массовый сбой — ${result.byMarker} карточек ждали досылки холодного обзвона; ` +
                    'проверьте журнал обработчика и ответы портала',
                { telegram: true, domain },
            );
        }
        this.logger.log(
            `[xo-rescue] ${domain}: по метке ${result.byMarker}, ` +
                `по дате ${result.byPlanDate}, холостой ход ` +
                `${result.orphanDryRun}, пропущено ${this.describeSkipped(result)}`,
        );
        return result;
    }

    /** Один тип сущности; возвращает, сколько бюджета израсходовано. */
    private async runEntity(
        domain: string,
        bitrix: BitrixService,
        portal: PortalModel,
        timezone: ETimeZone,
        entityType: XoRescueEntityType,
        thresholds: XoRescueThresholds,
        options: XoRescueOptions,
        budget: number,
        result: XoRescueRunResult,
    ): Promise<number> {
        const reader = new XoRescueCandidateReader(
            bitrix,
            portal,
            entityType,
            timezone,
        );
        const missing = reader.missingMarkerFields();
        if (missing.length) {
            /*
             * Без маркер-полей первый способ слеп. Это конфигурация
             * портала, а не данные, поэтому предупреждение одно на проход,
             * а не строка на каждый элемент.
             */
            result.warnings.push(
                `Маркер-поля (${missing.join(', ')}) не установлены на ${entityType} — ` +
                    'подстраховка по метке пропущена, нужна установка полей',
            );
        }

        const rows = [
            ...(missing.length ? [] : await reader.byMarker(result.warnings)),
        ];
        if (options.orphanEnabled) {
            rows.push(
                ...(await reader.byPlanDate(
                    thresholds.orphanNotBefore,
                    thresholds.orphanNotAfter,
                    result.warnings,
                )),
            );
        }
        await this.markAwaitingQueue(domain, entityType, rows);

        let spent = 0;
        const seen = new Set<number>();

        for (const item of rows) {
            if (spent >= budget) {
                result.warnings.push(
                    `Лимит за прогон исчерпан — остаток ${entityType} дожмётся следующим тиком`,
                );
                break;
            }
            // Один элемент мог попасть в обе выборки — считаем один раз.
            if (!item.entityId || seen.has(item.entityId)) continue;
            seen.add(item.entityId);

            const verdict = decideXoRescue(item.candidate, thresholds);
            if (verdict.action === 'skip') {
                result.skipped[verdict.reason] =
                    (result.skipped[verdict.reason] ?? 0) + 1;
                continue;
            }

            if (verdict.reason === 'orphan-xo-date' && options.orphanDryRun) {
                result.orphanDryRun += 1;
                this.logger.log(
                    `[xo-rescue][холостой ход] ${domain} ${entityType} ` +
                        `${item.entityId}: ${XO_RESCUE_REASON_TEXT[verdict.reason]} — ` +
                        'досылка выключена настройкой',
                );
                continue;
            }

            spent += 1;
            const sent = await this.dispatch(
                domain,
                portal,
                entityType,
                item,
                result.warnings,
            );
            if (!sent) continue;

            /*
             * Отметку «хук отправлен» крон НЕ ставит: её пишет обработчик
             * после фактической обработки, в одном батче с созданием работы.
             * Раньше крон ставил её сразу при постановке в окно, и упавшее
             * окно досылки навсегда прятало сделки от подстраховки
             * (09.11.2026: окно 10:43 на garant потеряло 17 сделок — спасло
             * лишь то, что метки не было). Не обработалось — следующий тик
             * дошлёт снова.
             */
            if (verdict.reason === 'marker-stuck') result.byMarker += 1;
            else result.byPlanDate += 1;
        }
        return spent;
    }

    /**
     * Досылка хука. Данные события собираются ИЗ КАРТОЧКИ тем же резолвером,
     * что и у самого хука, — крон не изобретает свой способ их прочитать.
     */
    private async dispatch(
        domain: string,
        portal: PortalModel,
        entityType: XoRescueEntityType,
        item: XoRescueRow,
        warnings: string[],
    ): Promise<boolean> {
        /*
         * Режим «клиент в работе» исходного запуска (адрес вебхука) — из
         * реестра запусков: карточка его не хранит, а досылать надо в том же
         * режиме, в каком пришёл запуск. Запись годится, только если принята
         * не раньше метки «взято в очередь» досылаемого запуска: иначе это
         * режим прошлого запуска (хук нового до нас не дошёл). Записи нет или
         * она старая — режим из поля карточки, иначе force (ревью 16.12.2026).
         */
        const busy = busyOfThisLaunch(
            await this.launches.recallBusy(
                domain,
                xoLaunchEntityKey(entityType, item.entityId),
            ),
            item.candidate.markers,
        );
        const resolution = resolveColdCallData({
            hook: {
                entityType:
                    entityType === 'company'
                        ? EnumColdCallEntityType.COMPANY
                        : EnumColdCallEntityType.DEAL,
                entityId: String(item.entityId),
                busy: busy ?? undefined,
                // force НЕ задаём: резолвер возьмёт «ОП ХО с очищением?» из
                // карточки — крон повторяет то, что выбрал отправивший, а
                // пустое поле даёт дефолт хука (N). Решение владельца
                // 19.10.2026 (прежде, с 12.09, крон слал только N).
                isTmc: EnumColdCallIsTmc.N,
            },
            entityRow: item.row,
            entityType,
            portal,
        });

        if (!resolution.data) {
            warnings.push(
                `${entityType} ${item.entityId}: не хватает данных ` +
                    `(${resolution.missing.map(m => m.fieldCode).join(', ')}) — досылка пропущена`,
            );
            return false;
        }

        await this.coldHook.createColdCallHook(domain, resolution.data);
        return true;
    }

    /**
     * Нижняя граница меток: позднейшая из «не старше N часов» и «учитывать
     * начиная с». Непонятную дату не угадываем — без неё граница по часам.
     */
    private markerNotBefore(
        now: Dayjs,
        timezone: ETimeZone,
        options: XoRescueOptions,
    ): Dayjs {
        const byAge = now.subtract(
            Math.max(1, options.markerMaxAgeHours),
            'hour',
        );
        const raw = options.markerSince.trim();
        if (!raw) return byAge;
        try {
            const since = parsePortalInput(raw, timezone);
            return since.isAfter(byAge) ? since : byAge;
        } catch {
            this.logger.warn(
                `[xo-rescue] «учитывать метки начиная с» не разобрано: «${raw}» — нужен формат ДД.ММ.ГГГГ ЧЧ:ММ`,
            );
            return byAge;
        }
    }

    private async thresholds(
        domain: string,
        timezone: ETimeZone,
        options: XoRescueOptions,
    ): Promise<XoRescueThresholds> {
        const now = dayjs().tz(timezone);
        const lookback = Math.max(1, options.orphanLookbackHours);

        /*
         * Нижняя граница окна: по календарным часам либо по рабочим дням.
         * Второй режим нужен там, где звонок с вечера пятницы иначе
         * выпадает из окна к утру вторника.
         */
        let orphanNotBefore = now.subtract(lookback, 'hour');
        if (options.orphanWorkingDays) {
            const { hours } = await this.workingHours.resolve(domain);
            orphanNotBefore = dayjs(
                workingHoursAgo(hours, now.toDate(), lookback, timezone),
            ).tz(timezone);
        }

        return {
            now,
            resendBefore: now.subtract(
                Math.max(1, options.resendAfterMinutes),
                'minute',
            ),
            markerNotBefore: this.markerNotBefore(now, timezone, options),
            orphanNotBefore,
            // Верхняя граница жёсткая: час на то, чтобы хук доработал сам.
            orphanNotAfter: now.subtract(1, 'hour'),
        };
    }

    /**
     * Карточки, хук по которым принят и ещё стоит в нашей очереди, — не
     * потерянные, а медленные: досылка поставила бы ХО второй раз. Один
     * запрос к реестру на всю выборку; реестр не ответил — решаем по меткам,
     * как раньше (досланный дубль всё равно отсечёт обработчик окна).
     */
    private async markAwaitingQueue(
        domain: string,
        entityType: XoRescueEntityType,
        rows: XoRescueRow[],
    ): Promise<void> {
        const keyOf = (item: XoRescueRow) =>
            xoLaunchEntityKey(entityType, item.entityId);
        const waiting = await this.launches.pending(domain, rows.map(keyOf));
        if (!waiting) return;
        for (const item of rows) {
            item.candidate.awaitingQueue = waiting.has(keyOf(item));
        }
    }

    private describeSkipped(result: XoRescueRunResult): string {
        const parts = Object.entries(result.skipped).map(
            ([reason, count]) =>
                `${XO_RESCUE_REASON_TEXT[reason as XoRescueReason]} — ${count}`,
        );
        return parts.length ? parts.join('; ') : 'нет';
    }
}
