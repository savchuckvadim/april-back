import { statSync } from 'node:fs';

/**
 * Схема ответа init/data. Поднять, когда новый код не может отдать запись,
 * собранную прежним кодом, даже один раз (сменилась форма, на которую
 * рассчитан фронт): ключ кэша сменится, и первое открытие соберёт каталог
 * синхронно. Обычные правки сборки поднимать её не обязывают — их ловит
 * отпечаток сборки ниже.
 */
export const INIT_CATALOG_SCHEMA = 'c1';

let fingerprint: string | null = null;

/**
 * Отпечаток выложенного кода: размер и время файла, из которого запущен этот
 * модуль. На проде это бандл webpack (dist/apps/konstructor/main.js) — у
 * всех копий одного образа он одинаков, у новой выкладки другой. Так
 * каталог, собранный прежним кодом, считается устаревшим без ручного
 * подъёма схемы. Файл не прочитался — пусто: версия держится на токене.
 */
export const initCatalogBuildFingerprint = (): string => {
    if (fingerprint !== null) return fingerprint;
    try {
        const file = statSync(__filename);
        fingerprint = `${file.size.toString(36)}${Math.trunc(file.mtimeMs).toString(36)}`;
    } catch {
        fingerprint = '';
    }
    return fingerprint;
};

/**
 * Версия ответа: схема, отпечаток кода, общий токен каталога и коэффициент
 * НДС рабса. Коэффициент живёт в настройках вендора (а без них — в env) и
 * в цены регионов попадает при сборке, поэтому входит в версию: его смена
 * делает копию устаревшей без отслеживания vendor_settings.
 */
export const composeInitCatalogVersion = (
    token: string,
    rabsVat: number,
): string =>
    [
        INIT_CATALOG_SCHEMA,
        initCatalogBuildFingerprint(),
        token,
        String(rabsVat),
    ].join('.');
