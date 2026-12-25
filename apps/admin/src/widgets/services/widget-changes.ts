import type { WidgetField } from '@lib/marketplace-core';
import {
    parseWidgetPlaceList,
    type VendorSettingKey,
    vendorSettingOf,
} from '@lib/vendor-settings';
import { widgetSettingKey } from './widget-setting-key';
import type { WidgetPatch, WidgetView } from './widget.types';

/** Как поля называются на странице — по ним человек находит ошибку. */
const FIELD_LABEL: Readonly<Record<WidgetField, string>> = {
    title: 'Название',
    frontUrl: 'Адрес фронта',
    places: 'Места встройки',
};

/** Одна запись в настройки вендора; null — снять значение из админки. */
export interface WidgetChange {
    key: VendorSettingKey;
    value: string | null;
}

export interface WidgetChanges {
    changes: WidgetChange[];
    /** Почему сохранить нельзя — по-русски, с названием поля; пусто — можно. */
    problems: string[];
}

type CheckedValue =
    | { ok: true; value: string | null }
    | { ok: false; reason: string };

/**
 * Что записать по правке виджета. Только проверяет и готовит: пишет сервис,
 * когда подошли все присланные поля. Значение, равное умолчанию, не
 * хранится копией — запись из админки снимается.
 */
export function widgetChanges(
    widget: WidgetView,
    patch: WidgetPatch,
): WidgetChanges {
    const changes: WidgetChange[] = [];
    const problems: string[] = [];
    const add = (
        field: WidgetField,
        check: (key: VendorSettingKey) => CheckedValue,
    ): void => {
        const key = widgetSettingKey(field, widget.code);
        const checked = check(key);
        if (checked.ok) changes.push({ key, value: checked.value });
        else problems.push(fieldProblem(FIELD_LABEL[field], checked.reason));
    };

    const { title, frontUrl, places } = patch;
    if (title !== undefined) {
        add('title', key => checkText(key, title, widget.title.defaultValue));
    }
    if (frontUrl !== undefined) {
        add('frontUrl', key =>
            checkText(key, frontUrl, widget.frontUrl.defaultValue),
        );
    }
    if (places !== undefined) {
        add('places', () => checkPlaces(places, widget.places.defaultValue));
    }
    return { changes, problems };
}

/** Строка: то же правило, что у настройки в реестре. */
function checkText(
    key: VendorSettingKey,
    raw: string | null,
    defaultValue: string,
): CheckedValue {
    if (raw === null) return { ok: true, value: null };
    const value = raw.trim();
    const reason = vendorSettingOf(key).validate?.(value) ?? null;
    if (reason) return { ok: false, reason };
    return { ok: true, value: value === defaultValue ? null : value };
}

/** Места хранятся строкой кодов через запятую. */
function checkPlaces(
    raw: readonly string[] | null,
    defaultValue: readonly string[],
): CheckedValue {
    if (raw === null) return { ok: true, value: null };
    const parsed = parseWidgetPlaceList(raw);
    if (!parsed.ok) return parsed;
    return {
        ok: true,
        value: samePlaces(parsed.places, defaultValue)
            ? null
            : parsed.places.join(', '),
    };
}

/** Один и тот же набор мест; порядок не важен, повторов в списках нет. */
const samePlaces = (
    left: readonly string[],
    right: readonly string[],
): boolean =>
    left.length === right.length && left.every(code => right.includes(code));

/** «Места встройки: место «X» указано дважды»; поле уже названо — как есть. */
const fieldProblem = (label: string, reason: string): string =>
    reason.startsWith(label)
        ? reason
        : `${label}: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;
