import type {
    IField,
    IPCategory,
    IPortal,
} from '@lib/portal-lib/portal/interfaces/portal.interface';

type Primitive = string | number | boolean | null | undefined;

/** Номера смарта и RPA, по которым код собирает запросы. */
const PROCESS_KEYS = [
    'bitrixId',
    'entityTypeId',
    'forStageId',
    'forStage',
    'crmId',
    'crm',
    'forFilterId',
    'forFilter',
] as const;
/** Названия смарта: заголовок элемента, когда своего не прислали. */
const SMART_TITLE_KEYS = ['title', 'name'] as const;
const PRESET_KEYS = [
    'bitrix_id',
    'xml_id',
    'entity_type_id',
    'country_id',
    'is_active',
] as const;
const MEASURE_KEYS = ['bitrixId', 'name', 'shortName', 'fullName'] as const;

/**
 * Число и строка с тем же числом — одно значение: Laravel отдаёт часть
 * номеров строками, а 0/1 вместо «нет/да».
 */
const normalize = (value: Primitive): string => {
    if (value === true) return '1';
    if (value === false) return '0';
    return value === null || value === undefined ? '' : String(value).trim();
};

class PortalMapFlattener {
    private readonly entries = new Map<string, string>();

    flatten(portal: IPortal): ReadonlyMap<string, string> {
        portal.deals?.forEach((deal, index) => {
            // Порядок воронок важен: код берёт и просто первую сделку портала.
            this.put(['deals', `#${index + 1}`], deal.code);
            this.entity(['deals', deal.code], deal);
        });
        this.entity(['lead'], portal.lead);
        this.entity(['company'], portal.company);
        this.entity(['contact'], portal.contact);
        portal.smarts?.forEach(smart => {
            const path = ['smarts', smart.type, smart.group];
            // Код ищет смарт и просто по типу — берёт первый.
            this.put(['smarts', smart.type, '#1'], smart.entityTypeId);
            this.pick(path, smart, [...PROCESS_KEYS, ...SMART_TITLE_KEYS]);
            this.entity(path, smart);
        });
        portal.rpas?.forEach(rpa => {
            this.pick(['rpas', rpa.code], rpa, [
                'bitrixId',
                'typeId',
                'entityTypeId',
                'forStageId',
                'crmId',
                'forFilterId',
            ]);
            this.entity(['rpas', rpa.code], rpa);
        });
        (portal.bitrixLists ?? portal.lists)?.forEach(list => {
            const path = ['lists', list.type, list.group];
            this.put([...path, 'bitrixId'], list.bitrixId);
            this.fields(path, list.bitrixfields ?? list.fields);
        });
        portal.measures?.forEach(measure =>
            this.pick(
                ['measures', measure.measure?.code],
                measure,
                MEASURE_KEYS,
            ),
        );
        portal.bx_rq?.forEach(preset =>
            this.pick(['bx_rq', preset.code], preset, PRESET_KEYS),
        );
        this.group(['departament'], portal.departament);
        this.group(['bitrixCallingTasksGroup'], portal.bitrixCallingTasksGroup);
        portal.callingGroups?.forEach(group =>
            this.put(['callingGroups', group.group], group.bitrixId),
        );
        return this.entries;
    }

    private entity(
        path: Primitive[],
        entity:
            | { bitrixfields?: IField[]; categories?: IPCategory[] }
            | undefined,
    ): void {
        this.fields(path, entity?.bitrixfields);
        entity?.categories?.forEach(category => {
            const at = [...path, 'categories', category.code];
            this.put([...at, 'bitrixId'], category.bitrixId);
            category.stages?.forEach(stage =>
                this.put([...at, 'stages', stage.code], stage.bitrixId),
            );
        });
    }

    private fields(path: Primitive[], fields: IField[] | undefined): void {
        fields?.forEach(field => {
            const at = [...path, 'fields', field.code];
            this.put([...at, 'bitrixId'], field.bitrixId);
            this.put([...at, 'type'], field.type);
            field.items?.forEach(item =>
                this.put([...at, 'items', item.code], item.bitrixId),
            );
        });
    }

    private group(
        path: Primitive[],
        row: { group: string; bitrixId: number } | undefined,
    ): void {
        if (row) this.pick(path, row, ['group', 'bitrixId'] as const);
    }

    private pick<TRow extends object, TKey extends keyof TRow>(
        path: Primitive[],
        row: TRow,
        keys: readonly TKey[],
    ): void {
        keys.forEach(key =>
            this.put([...path, String(key)], row[key] as Primitive),
        );
    }

    private put(path: Primitive[], value: Primitive): void {
        const key = path.map(normalize).join('.');
        if (!this.entries.has(key)) this.entries.set(key, normalize(value));
    }
}

/**
 * Карта портала плоским списком «путь из кодов → номер в Битрикс24».
 *
 * В список попадает только то, что читает код: номера полей, вариантов,
 * воронок, стадий, смартов, RPA, списков, единиц измерения, реквизитов,
 * отдела и групп задач, а ещё названия смартов. Повтор кода внутри раздела
 * пропускается: код берёт первое совпадение, значит, и сверять надо его.
 */
export const flattenPortalMap = (
    portal: IPortal,
): ReadonlyMap<string, string> => new PortalMapFlattener().flatten(portal);
