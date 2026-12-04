import {
    CALL_REPORT_SECTION_CODES,
    type CallReportSectionCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    parseCheckpoints,
    validateErrorConditions,
    validateGroupLimit,
} from './methodology-checkpoint.validator';
import { parseGoalFields } from './methodology-goal.validator';
import { parseStabilityFields } from './methodology-stability.validator';
import {
    isCallType,
    isRecord,
    isSection,
    parseConditions,
    parseOption,
    parseTypes,
    parseVerify,
    text,
} from './methodology-validator.util';
import {
    ANCHOR_BANDS,
    CAP_MAX_MAX,
    CAP_MAX_MIN,
    CHECKPOINT_CODE_PATTERN,
    METHODOLOGY_CAP_TARGETS,
    METHODOLOGY_CODE_PATTERN,
    METHODOLOGY_PASS_MODES,
    METHODOLOGY_VERSION_PATTERN,
    type Methodology,
    type MethodologyAnchors,
    type MethodologyCap,
    type MethodologyPassMode,
    type MethodologyRelevance,
} from './methodology.types';

/** Результат проверки конфига: методика либо список ошибок на русском. */
export type MethodologyParseResult =
    | { ok: true; value: Methodology }
    | { ok: false; errors: string[] };

function parseCaps(
    input: unknown,
    allowedTypes: ReadonlySet<string>,
    checkpointCodes: ReadonlySet<string>,
    errors: string[],
): MethodologyCap[] {
    if (input === undefined) return [];
    if (!Array.isArray(input)) {
        errors.push('caps: нужен список ограничителей');
        return [];
    }
    const seen = new Set<string>();
    const result: MethodologyCap[] = [];
    input.forEach((item, index) => {
        const path = `caps[${index}]`;
        if (!isRecord(item)) {
            errors.push(`${path}: ограничитель должен быть объектом`);
            return;
        }
        const code = text(item.code);
        if (code === null || !CHECKPOINT_CODE_PATTERN.test(code)) {
            errors.push(
                `${path}.code: код ограничителя — латиница, цифры, точка, подчёркивание, дефис`,
            );
            return;
        }
        if (seen.has(code))
            errors.push(`${path}.code: ограничитель «${code}» повторяется`);
        seen.add(code);
        const title = text(item.title);
        if (title === null)
            errors.push(`${path}.title: нужна формулировка ограничителя`);
        const target = typeof item.target === 'string' ? item.target : '';
        if (!(METHODOLOGY_CAP_TARGETS as readonly string[]).includes(target)) {
            errors.push(
                `${path}.target: раздел (${CALL_REPORT_SECTION_CODES.join(', ')}) или total`,
            );
        }
        const max = item.max;
        if (
            typeof max !== 'number' ||
            !Number.isInteger(max) ||
            max < CAP_MAX_MIN ||
            max > CAP_MAX_MAX
        ) {
            errors.push(
                `${path}.max: целое от ${CAP_MAX_MIN} до ${CAP_MAX_MAX}`,
            );
        }
        const when = parseConditions(
            item.when,
            `${path}.when`,
            checkpointCodes,
            errors,
        );
        const cap: MethodologyCap = {
            code,
            title: title ?? '',
            when,
            target: target as MethodologyCap['target'],
            max: typeof max === 'number' ? max : CAP_MAX_MAX,
        };
        if (item.types !== undefined) {
            cap.types = parseTypes(
                item.types,
                `${path}.types`,
                allowedTypes,
                errors,
            );
        }
        result.push(cap);
    });
    return result;
}

function parseSpirals(
    input: unknown,
    allowedTypes: ReadonlySet<string>,
    errors: string[],
): Methodology['spirals'] {
    if (input === undefined) return { enabled: false, minFull: 0, types: [] };
    if (!isRecord(input) || typeof input.enabled !== 'boolean') {
        errors.push('spirals: нужен объект с полем enabled (true/false)');
        return { enabled: false, minFull: 0, types: [] };
    }
    const minFull = input.minFull ?? 0;
    if (
        typeof minFull !== 'number' ||
        !Number.isInteger(minFull) ||
        minFull < 0 ||
        minFull > 10
    ) {
        errors.push('spirals.minFull: целое от 0 до 10');
    }
    const types = input.enabled
        ? parseTypes(input.types, 'spirals.types', allowedTypes, errors)
        : [];
    return {
        enabled: input.enabled,
        minFull: typeof minFull === 'number' ? minFull : 0,
        types,
    };
}

function parseAnchors(
    input: unknown,
    errors: string[],
): MethodologyAnchors | undefined {
    if (input === undefined) return undefined;
    if (!isRecord(input)) {
        errors.push('sectionAnchors: нужен объект «раздел → полосы»');
        return undefined;
    }
    const anchors: MethodologyAnchors = {};
    for (const [section, bands] of Object.entries(input)) {
        if (!isSection(section)) {
            errors.push(`sectionAnchors: неизвестный раздел «${section}»`);
            continue;
        }
        if (!isRecord(bands)) {
            errors.push(
                `sectionAnchors.${section}: нужен объект «полоса → описание»`,
            );
            continue;
        }
        const parsed: Partial<Record<(typeof ANCHOR_BANDS)[number], string>> =
            {};
        for (const [band, value] of Object.entries(bands)) {
            if (!(ANCHOR_BANDS as readonly string[]).includes(band)) {
                errors.push(
                    `sectionAnchors.${section}: неизвестная полоса «${band}»`,
                );
            } else if (text(value) === null) {
                errors.push(
                    `sectionAnchors.${section}.${band}: нужно описание полосы`,
                );
            } else {
                parsed[band as (typeof ANCHOR_BANDS)[number]] =
                    text(value) ?? '';
            }
        }
        anchors[section] = parsed;
    }
    return anchors;
}

function parseRelevance(
    input: unknown,
    allowedTypes: ReadonlySet<string>,
    errors: string[],
): MethodologyRelevance | undefined {
    if (input === undefined) return undefined;
    if (!isRecord(input)) {
        errors.push('relevance: нужен объект «тип звонка → раздел → 0–100»');
        return undefined;
    }
    const relevance: MethodologyRelevance = {};
    for (const [type, sections] of Object.entries(input)) {
        if (!isCallType(type) || !allowedTypes.has(type)) {
            errors.push(`relevance: тип «${type}» не входит в типы методики`);
            continue;
        }
        if (!isRecord(sections)) {
            errors.push(`relevance.${type}: нужен объект «раздел → 0–100»`);
            continue;
        }
        const parsed: Partial<Record<CallReportSectionCode, number>> = {};
        for (const [section, value] of Object.entries(sections)) {
            if (!isSection(section)) {
                errors.push(
                    `relevance.${type}: неизвестный раздел «${section}»`,
                );
            } else if (
                typeof value !== 'number' ||
                !Number.isInteger(value) ||
                value < 0 ||
                value > 100
            ) {
                errors.push(`relevance.${type}.${section}: целое от 0 до 100`);
            } else {
                parsed[section] = value;
            }
        }
        relevance[type] = parsed;
    }
    return relevance;
}

function parseKnowledge(
    input: unknown,
    errors: string[],
): Record<string, string> | undefined {
    if (input === undefined) return undefined;
    if (!isRecord(input)) {
        errors.push('knowledge: нужен объект «kind базы знаний → слой»');
        return undefined;
    }
    const knowledge: Record<string, string> = {};
    for (const [kind, layer] of Object.entries(input)) {
        if (!CHECKPOINT_CODE_PATTERN.test(kind) || text(layer) === null) {
            errors.push(
                `knowledge.${kind}: kind и слой — латиница, цифры, дефис`,
            );
        } else {
            knowledge[kind] = text(layer) ?? '';
        }
    }
    return knowledge;
}

/**
 * Разбор и проверка JSON-конфига методики. Ошибки копятся все сразу — админ
 * правит форму за один заход. Лишние поля отбрасываются.
 */
export function parseMethodology(input: unknown): MethodologyParseResult {
    if (!isRecord(input)) {
        return { ok: false, errors: ['конфиг методики должен быть объектом'] };
    }
    const errors: string[] = [];
    const code = text(input.code);
    if (code === null || !METHODOLOGY_CODE_PATTERN.test(code)) {
        errors.push(
            'code: код методики — латиница, цифры и дефис, от 2 до 64 знаков',
        );
    }
    const title = text(input.title);
    if (title === null) errors.push('title: нужно название методики');
    const version = text(input.version) ?? '1.0.0';
    if (!METHODOLOGY_VERSION_PATTERN.test(version)) {
        errors.push('version: вид major.minor.patch, например 1.0.0');
    }
    const types = parseTypes(input.types, 'types', null, errors);
    const allowedTypes = new Set<string>(types);
    const principles = Array.isArray(input.principles)
        ? input.principles
              .filter((item): item is string => text(item) !== null)
              .map(item => item.trim())
        : [];
    if (input.principles !== undefined && !Array.isArray(input.principles)) {
        errors.push('principles: нужен список коротких правил');
    }
    const checkpoints = parseCheckpoints(
        input.checkpoints,
        allowedTypes,
        errors,
    );
    const checkpointCodes = new Set(
        checkpoints.map(checkpoint => checkpoint.code),
    );
    const caps = parseCaps(input.caps, allowedTypes, checkpointCodes, errors);
    validateErrorConditions(checkpoints, caps, errors);
    const stabilityFields = parseStabilityFields(input, checkpoints, errors);
    const spirals = parseSpirals(input.spirals, allowedTypes, errors);
    const sectionAnchors = parseAnchors(input.sectionAnchors, errors);
    const relevance = parseRelevance(input.relevance, allowedTypes, errors);
    const knowledge = parseKnowledge(input.knowledge, errors);
    const passMode = parseOption<MethodologyPassMode>(
        input.passMode,
        METHODOLOGY_PASS_MODES,
        'passMode',
        'single (все пункты одним запросом) или groups (запрос на каждую группу пунктов)',
        errors,
    );
    if (passMode === 'groups') validateGroupLimit(types, checkpoints, errors);
    const verify = parseVerify(input.verify, errors);
    const goalFields = parseGoalFields(
        input,
        allowedTypes,
        checkpoints,
        errors,
    );
    if (checkpoints.length === 0 && caps.length === 0 && !spirals.enabled) {
        errors.push(
            'методика пуста: нужен хотя бы один пункт, ограничитель или спирали',
        );
    }
    if (errors.length) return { ok: false, errors };

    const value: Methodology = {
        code: code ?? '',
        title: title ?? '',
        version,
        types,
        principles,
        checkpoints,
        caps,
        spirals,
    };
    if (sectionAnchors !== undefined) value.sectionAnchors = sectionAnchors;
    if (relevance !== undefined) value.relevance = relevance;
    if (knowledge !== undefined) value.knowledge = knowledge;
    if (passMode !== undefined) value.passMode = passMode;
    if (verify !== undefined) value.verify = verify;
    return { ok: true, value: { ...value, ...goalFields, ...stabilityFields } };
}
