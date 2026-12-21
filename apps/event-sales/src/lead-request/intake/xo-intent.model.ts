import {
    PbxEntityType,
    PortalModel,
} from '@lib/portal-lib/portal/services/portal.model';
import {
    toXoBusyMode,
    toXoStageMode,
    XO_INTENT_FIELD_CODES,
    XoBusyMode,
    XoStageMode,
} from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-xo-event.enum';
import { bxFieldBool, bxFieldText } from '@lib/shared/lib/utils';
import { findPbxSalesEventField } from '@lib/portal-lib/pbx/domain/src/field/type/sales/event/pbx-sales-event-field.type';

type BxRow = Record<string, unknown>;

/**
 * Намерение хука, вычитанное из карточки: «КАК обрабатывать».
 *
 * Здесь ТОЛЬКО прочитанное, без дефолтов: `null` везде означает «поле не
 * заполнено» и отличается от `false` («заполнено и снято»). Разница
 * принципиальная — по null вызывающий применяет свою политику, по false
 * выключает сценарий. Подставь модель дефолт сама — отличить эти два
 * случая стало бы нечем.
 */
export interface XoIntent {
    /**
     * Режим стадии из поля; null — робот не указал (или указал мусор).
     * Решение принимает `resolveXoStageMode`: `new` требует подтверждения,
     * что это заявка с сайта, и молча его подставить нельзя.
     */
    stageMode: XoStageMode | null;
    /** Ставить ХО-сделку; null — поле не заполнено. */
    isXo: boolean | null;
    /** Забрать клиента у другого сотрудника; null — поле не заполнено. */
    isForce: boolean | null;
    /**
     * Клиент уже в работе: забрать / обойти / поставить работающему;
     * null — поле не заполнено (или мусор), решает `force`.
     */
    busyMode: XoBusyMode | null;
    /**
     * `busyMode` прочитан по канонному имени поля (`UF_CRM_OP_XO_BUSY_MODE`),
     * потому что в слепке портала поля нет — поставили руками, слепок не
     * обновлён. Режим работает, но сброс и диагностика идут по слепку.
     */
    busyModeByCanonical: boolean;
    /**
     * В поле непустое, но нераспознанное значение (свободный ввод, опечатка:
     * «обойти», «skip,»). Режим тогда — `skip`: не трогать работу безопаснее,
     * чем молча забрать клиента по force из адреса. Здесь — что было в поле,
     * для предупреждения.
     */
    busyModeUnknownValue: string | null;
}

/**
 * Чтение полей НАМЕРЕНИЯ ХУКА (см. {@link XO_INTENT_FIELD_CODES}).
 *
 * Отделено от `XoRoutingModel` по ответственности: та отвечает на «КОМУ и
 * КОГДА» и решает готовность элемента к разбору, эта — на «КАК», и на
 * готовность не влияет вовсе (у каждого флага есть дефолт).
 *
 * НЕ @Injectable: чистая модель, создаётся `new` рядом с PortalModel —
 * иначе PortalModel пришлось бы держать в поле сервиса, а это race
 * condition между доменами (правило из CLAUDE.md).
 */
export class XoIntentModel {
    constructor(
        private readonly portal: PortalModel,
        private readonly entityType: PbxEntityType,
    ) {}

    /** Намерение из строки Битрикса; незаполненные поля → null. */
    read(row: BxRow): XoIntent {
        const busyRaw = bxFieldText(
            this.valueOf(row, XO_INTENT_FIELD_CODES.busyMode) ??
                this.canonicalValue(row, XO_INTENT_FIELD_CODES.busyMode),
        );
        const busyParsed = toXoBusyMode(busyRaw);
        return {
            stageMode: toXoStageMode(
                bxFieldText(this.valueOf(row, XO_INTENT_FIELD_CODES.stageMode)),
            ),
            isXo: bxFieldBool(this.valueOf(row, XO_INTENT_FIELD_CODES.isXo)),
            isForce: bxFieldBool(
                this.valueOf(row, XO_INTENT_FIELD_CODES.isForce),
            ),
            busyMode: busyParsed ?? (busyRaw ? 'skip' : null),
            busyModeUnknownValue: busyRaw && !busyParsed ? busyRaw : null,
            busyModeByCanonical:
                this.fieldName(XO_INTENT_FIELD_CODES.busyMode) === null &&
                this.canonicalValue(row, XO_INTENT_FIELD_CODES.busyMode) !==
                    undefined,
        };
    }

    /**
     * Коды полей намерения, которых НЕТ в слепке портала.
     *
     * В отличие от маршрутизации это НЕ блокер: хук отработает на дефолтах.
     * Но знать полезно — «робот пишет new, а сделка уезжает в Холодную»
     * выглядит как баг обработки, хотя на деле поле просто не установлено.
     */
    missingIntentFields(): string[] {
        return Object.values(XO_INTENT_FIELD_CODES).filter(
            code => this.fieldName(code) === null,
        );
    }

    /** Значение поля по pbx-коду; поле не установлено на портале → undefined. */
    private valueOf(row: BxRow, code: string): unknown {
        const name = this.fieldName(code);
        return name ? row[name] : undefined;
    }

    /**
     * Значение по КАНОННОМУ имени (`UF_CRM_<код из реестра>`), когда поля
     * нет в слепке портала. Только для «ОП ХО: клиент в работе»: поле
     * могли поставить руками, а слепок не обновить — режим из карточки
     * тогда молча терялся бы, и хук шёл бы по force из адреса.
     */
    private canonicalValue(row: BxRow, code: string): unknown {
        const key = this.canonicalKey(code);
        return key ? row[key] : undefined;
    }

    /** Канонное UF-имя поля для сущности по реестру; null — у сущности поля нет. */
    private canonicalKey(code: string): string | null {
        const field = findPbxSalesEventField(
            code as Parameters<typeof findPbxSalesEventField>[0],
        ) as Record<string, unknown> | undefined;
        const bitrixId = field?.[this.entityType];
        return typeof bitrixId === 'string' && bitrixId
            ? `UF_CRM_${bitrixId}`
            : null;
    }

    /**
     * Ключ поля «ОП ХО: клиент в работе» в строке Битрикса: по слепку, а без
     * него — канонное имя, если оно есть в строке; null — поля нет нигде.
     * Нужен, чтобы сбросить `take` после отработки и при устаревшем слепке —
     * иначе он залипал бы в карточке и через месяцы реанимация отказников
     * забрала бы клиента у коллеги.
     */
    busyModeFieldKey(row: BxRow): string | null {
        const fromSnapshot = this.fieldName(XO_INTENT_FIELD_CODES.busyMode);
        if (fromSnapshot) return fromSnapshot;
        const canonical = this.canonicalKey(XO_INTENT_FIELD_CODES.busyMode);
        return canonical && canonical in row ? canonical : null;
    }

    /** UF-имя поля портала по коду; null — поле не установлено. */
    private fieldName(code: string): string | null {
        const field = this.portal.getEntityFieldByCode(this.entityType, code);
        return field ? this.portal.getFieldBitrixId(field) : null;
    }
}
