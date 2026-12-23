import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';

/**
 * Схема ответа init/data. Поднять, когда новый код не может отдать запись,
 * собранную прежним кодом, даже один раз (сменилась форма, на которую
 * рассчитан фронт): ключ кэша сменится, и первое открытие соберёт каталог
 * синхронно. Обычные правки сборки поднимать её не обязывают — их ловит
 * отпечаток сборки ниже.
 */
export const INIT_CATALOG_SCHEMA = 'c1';

/** Длина отпечатка содержимого в версии, знаков hex */
const CONTENT_HASH_LENGTH = 16;

let fingerprint: string | null = null;

/**
 * Отпечаток выложенного кода: размер и время файла, из которого запущен этот
 * модуль. На проде это бандл webpack (dist/apps/konstructor/main.js) — у
 * всех копий одного образа он одинаков, у новой выкладки другой. Так
 * запись, собранная прежним кодом, считается устаревшей без ручного
 * подъёма схемы. Файл не прочитался — пусто: источник держится на токене.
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
 * Источник записи кэша: схема, отпечаток кода, общий токен каталога и
 * коэффициент НДС рабса. Совпал с текущим — запись собрана при тех же
 * данных и том же коде; не совпал — запись устарела и пересобирается в фоне.
 * Коэффициент живёт в настройках вендора (а без них — в env) и в цены
 * регионов попадает при сборке, поэтому входит сюда без отслеживания
 * vendor_settings. Фронту источник не виден.
 */
export const composeInitCatalogSource = (
    token: string,
    rabsVat: number,
): string =>
    [
        INIT_CATALOG_SCHEMA,
        initCatalogBuildFingerprint(),
        token,
        String(rabsVat),
    ].join('.');

/**
 * Версия каталога для фронта — отпечаток содержимого: sha1 сериализованного
 * каталога, 16 знаков. Меняется ровно тогда, когда меняется то, что получит
 * фронт, в том числе после правок мимо Prisma (ручной SQL, установка полей
 * из Laravel), потерянного подъёма токена или долгой транзакции: плановая
 * пересборка с новым содержимым даёт новую версию. Пересборка без изменений
 * отдаёт ту же версию, и фронт каталог заново не скачивает.
 */
export const initCatalogContentVersion = (catalogJson: string): string =>
    `${INIT_CATALOG_SCHEMA}.${createHash('sha1')
        .update(catalogJson)
        .digest('hex')
        .slice(0, CONTENT_HASH_LENGTH)}`;
