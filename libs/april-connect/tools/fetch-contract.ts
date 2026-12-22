/**
 * Скачивает схему сервера оплат (https://april-garant.ru/openapi.json),
 * оставляет нужную клиенту часть, пишет её в openapi/pay.openapi.json и
 * перегенерирует типы. Запуск: npm run april-connect:contract [-- --check]
 *
 * Нужны: сеть Tailscale (выходной узел april-garant-beget) и переменные
 * APRIL_CONNECT_DOCS_USER / APRIL_CONNECT_DOCS_PASSWORD (Basic Auth
 * документации). Значения нигде не печатаются.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import axios, { type AxiosResponse, isAxiosError } from 'axios';
import { validateHttpsUrl } from '@lib/vendor-settings';
import {
    diffContracts,
    extractPayContract,
    formatDiffSummary,
    missingHealthPaths,
    serializeContract,
} from './contract';

const DEFAULT_BASE_URL = 'https://april-garant.ru';
const TIMEOUT_MS = 30_000;
const CONTRACT_FILE = join(__dirname, '..', 'openapi', 'pay.openapi.json');
const TAILSCALE_HINT =
    'документация доступна только из сети Tailscale (выходной узел april-garant-beget)';

/** Ошибка с понятным текстом для консоли (без секретов). */
class ContractCommandError extends Error {}

/** .env из текущей папки, если он есть; уже заданные переменные не перезаписываются. */
function loadEnvFile(): void {
    try {
        process.loadEnvFile('.env');
    } catch {
        // файла нет: переменные могут быть заданы в окружении
    }
}

function readSettings(): { url: string; user: string; password: string } {
    const baseUrl = (
        process.env.APRIL_CONNECT_PAY_BASE_URL?.trim() || DEFAULT_BASE_URL
    ).replace(/\/+$/, '');
    const insecure = validateHttpsUrl(baseUrl);
    if (insecure) {
        throw new ContractCommandError(
            `APRIL_CONNECT_PAY_BASE_URL отклонён: ${insecure}`,
        );
    }
    const user = process.env.APRIL_CONNECT_DOCS_USER?.trim();
    const password = process.env.APRIL_CONNECT_DOCS_PASSWORD;
    if (!user || !password) {
        throw new ContractCommandError(
            'Задайте APRIL_CONNECT_DOCS_USER и APRIL_CONNECT_DOCS_PASSWORD (логин и пароль документации сервера оплат) в окружении или в .env',
        );
    }
    return { url: `${baseUrl}/openapi.json`, user, password };
}

async function download(
    url: string,
    user: string,
    password: string,
): Promise<unknown> {
    let response: AxiosResponse<unknown>;
    try {
        response = await axios.get<unknown>(url, {
            auth: { username: user, password },
            maxRedirects: 0,
            timeout: TIMEOUT_MS,
            validateStatus: () => true,
            headers: { Accept: 'application/json' },
        });
    } catch (error) {
        // текст ошибки axios не печатаем целиком: в нём может быть адрес и заголовки
        const code = isAxiosError(error) ? (error.code ?? 'сеть') : 'сеть';
        throw new ContractCommandError(
            `Не удалось получить схему (${code}): ${TAILSCALE_HINT}`,
        );
    }
    const { status } = response;
    if (status === 401) {
        throw new ContractCommandError(
            'Неверный логин или пароль документации (HTTP 401)',
        );
    }
    if (status === 403) {
        throw new ContractCommandError(`HTTP 403: ${TAILSCALE_HINT}`);
    }
    if (status >= 300 && status < 400) {
        throw new ContractCommandError(
            `Сервер ответил перенаправлением (HTTP ${status}); за ними не идём, проверьте APRIL_CONNECT_PAY_BASE_URL`,
        );
    }
    if (status < 200 || status >= 300) {
        throw new ContractCommandError(`Сервер ответил HTTP ${status}`);
    }
    if (typeof response.data !== 'object' || response.data === null) {
        throw new ContractCommandError(
            'Ответ не похож на схему OpenAPI (не JSON-объект)',
        );
    }
    return response.data;
}

async function main(): Promise<number> {
    const check = process.argv.includes('--check');
    loadEnvFile();
    const { url, user, password } = readSettings();

    const full = await download(url, user, password);
    const next = extractPayContract(full);
    const missing = missingHealthPaths(next);
    if (missing.length > 0) {
        console.log(
            `В схеме сервера нет путей ${missing.join(', ')}: типы ответов проверки здоровья остаются ручными (src/health.types.ts).`,
        );
    }

    let previous: unknown = {};
    try {
        previous = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'));
    } catch {
        console.log(
            'Прежней копии нет или она не читается: сравнивать не с чем.',
        );
    }
    const diffs = diffContracts(previous, next);
    console.log(formatDiffSummary(diffs));

    if (check) {
        if (diffs.length > 0) {
            console.log(
                'Копия контракта устарела: npm run april-connect:contract',
            );
            return 1;
        }
        return 0;
    }
    if (diffs.length === 0) return 0;

    writeFileSync(CONTRACT_FILE, serializeContract(next), 'utf8');
    console.log('Записано: libs/april-connect/openapi/pay.openapi.json');
    const types = spawnSync('npm', ['run', 'april-connect:types'], {
        stdio: 'inherit',
        shell: true,
    });
    if (types.status !== 0) {
        throw new ContractCommandError(
            'Схема записана, но генерация типов упала: запустите npm run april-connect:types и посмотрите ошибку',
        );
    }
    console.log('Типы перегенерированы. Дальше: npm run typecheck и тесты.');
    return 0;
}

if (require.main === module) {
    main()
        .then(code => process.exit(code))
        .catch((error: unknown) => {
            console.error(
                error instanceof ContractCommandError
                    ? error.message
                    : 'Непредвиденная ошибка команды',
            );
            process.exit(2);
        });
}
