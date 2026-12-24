import { GOOGLE_SHEETS_ERROR } from '../constants/google-sheets.const';
import { GoogleSheetsError } from '../lib/google-sheets.error';
import { GoogleSheetsHttpService } from '../services/google-sheets-http.service';
import { GoogleSpreadsheetSession } from '../services/google-spreadsheet.session';
import { fakeEnv, jsonResponse } from './google-sheets.fixture';

const SHEET = 'sheet-id_123';

const setup = (responses: Response[], proxied = false) => {
    const env = fakeEnv();
    let index = 0;
    const egress = {
        fetch: jest.fn((url: string, init?: RequestInit) => {
            void url;
            void init;
            const response = responses[Math.min(index++, responses.length - 1)];
            return Promise.resolve(response.clone());
        }),
        isProxied: jest.fn(() => proxied),
    };
    const tokens = {
        accessToken: jest
            .fn<Promise<string>, []>()
            .mockResolvedValueOnce('token-1')
            .mockResolvedValue('token-2'),
        invalidate: jest.fn(),
    };
    const limiter = { wait: jest.fn(() => Promise.resolve()) };
    const http = new GoogleSheetsHttpService(
        tokens as never,
        egress as never,
        limiter as never,
        env,
    );
    const session = new GoogleSpreadsheetSession(http, SHEET);
    return { session, egress, tokens, limiter, env };
};

const failureOf = async (
    promise: Promise<unknown>,
): Promise<GoogleSheetsError> => {
    try {
        await promise;
    } catch (error) {
        if (error instanceof GoogleSheetsError) return error;
        throw error;
    }
    throw new Error('ожидалась ошибка');
};

describe('GoogleSheetsHttpService', () => {
    it('диапазоны — в query (кодируются целиком), не в пути; токен в заголовке', async () => {
        const { session, egress, limiter } = setup([
            jsonResponse(200, { valueRanges: [{ range: 'x', values: [[1]] }] }),
        ]);
        const ranges = await session.batchGetValues(["'April: данные'!1:2"]);
        expect(ranges).toEqual([{ range: 'x', values: [[1]] }]);
        const [url, init] = egress.fetch.mock.calls[0];
        const { pathname, searchParams } = new URL(url);
        expect(pathname).toBe(`/v4/spreadsheets/${SHEET}/values:batchGet`);
        expect(url).toContain('%20');
        expect(searchParams.getAll('ranges')).toEqual(["'April: данные'!1:2"]);
        expect(searchParams.get('valueRenderOption')).toBe('UNFORMATTED_VALUE');
        expect(init?.headers).toEqual({ Authorization: 'Bearer token-1' });
        expect(limiter.wait).toHaveBeenCalledWith(SHEET);
        expect(session.stats).toEqual({
            requests: 1,
            retries: 0,
            viaProxy: false,
        });
    });

    it('запись значений — RAW в теле, признак прокси — в счётчиках', async () => {
        const { session, egress } = setup(
            [jsonResponse(200, { totalUpdatedCells: 2 })],
            true,
        );
        await session.batchUpdateValues([
            { range: "'Л'!A1:B1", values: [[1, '']] },
        ]);
        const [, init] = egress.fetch.mock.calls[0];
        expect(JSON.parse(init?.body as string)).toEqual({
            valueInputOption: 'RAW',
            data: [{ range: "'Л'!A1:B1", values: [[1, '']] }],
            includeValuesInResponse: false,
        });
        expect(session.stats.viaProxy).toBe(true);
    });

    it('401 — один повтор с новым токеном', async () => {
        const { session, tokens, egress } = setup([
            jsonResponse(401, {
                error: { code: 401, status: 'UNAUTHENTICATED' },
            }),
            jsonResponse(200, { properties: { title: 'KPI' }, sheets: [] }),
        ]);
        const meta = await session.getSpreadsheet();
        expect(meta.properties?.title).toBe('KPI');
        expect(tokens.invalidate).toHaveBeenCalledTimes(1);
        const second = egress.fetch.mock.calls[1][1];
        expect(second?.headers).toEqual({ Authorization: 'Bearer token-2' });
        expect(session.stats).toEqual({
            requests: 2,
            retries: 1,
            viaProxy: false,
        });
    });

    it('401 и после нового токена — ошибка auth без бесконечных повторов', async () => {
        const { session, egress } = setup([
            jsonResponse(401, { error: { status: 'UNAUTHENTICATED' } }),
        ]);
        const error = await failureOf(session.getSpreadsheet());
        expect(error.code).toBe(GOOGLE_SHEETS_ERROR.auth);
        expect(egress.fetch).toHaveBeenCalledTimes(2);
    });

    it.each([
        [
            403,
            {
                error: {
                    status: 'PERMISSION_DENIED',
                    message: 'The caller does not have permission',
                },
            },
            GOOGLE_SHEETS_ERROR.forbidden,
        ],
        [
            403,
            {
                error: {
                    status: 'PERMISSION_DENIED',
                    details: [{ reason: 'SERVICE_DISABLED' }],
                },
            },
            GOOGLE_SHEETS_ERROR.apiDisabled,
        ],
        [404, { error: { status: 'NOT_FOUND' } }, GOOGLE_SHEETS_ERROR.notFound],
        [
            400,
            {
                error: {
                    status: 'INVALID_ARGUMENT',
                    message: 'Unable to parse range',
                },
            },
            GOOGLE_SHEETS_ERROR.badRequest,
        ],
    ])('%i — без повтора, код причины', async (status, body, code) => {
        const { session, egress, env } = setup([
            jsonResponse(status, body),
            jsonResponse(200, {}),
        ]);
        const error = await failureOf(session.getSpreadsheet());
        expect(error.code).toBe(code);
        expect(error.httpStatus).toBe(status);
        expect(egress.fetch).toHaveBeenCalledTimes(1);
        expect(env.sleeps).toEqual([]);
    });

    it('429 все попытки — rateLimited после 4 запросов', async () => {
        const { session, egress, env } = setup([
            jsonResponse(429, { error: { status: 'RESOURCE_EXHAUSTED' } }),
        ]);
        const error = await failureOf(session.getSpreadsheet());
        expect(error.code).toBe(GOOGLE_SHEETS_ERROR.rateLimited);
        expect(egress.fetch).toHaveBeenCalledTimes(4);
        expect(env.sleeps).toHaveLength(3);
        expect(session.stats.retries).toBe(3);
    });

    it('дописывание строк при 503 не повторяется (иначе дубли)', async () => {
        const { session, egress } = setup([
            jsonResponse(503, { error: { status: 'UNAVAILABLE' } }),
            jsonResponse(200, {}),
        ]);
        const error = await failureOf(
            session.batchUpdate(
                [
                    {
                        appendCells: {
                            sheetId: 1,
                            rows: [],
                            fields: 'userEnteredValue',
                        },
                    },
                ],
                'дописывание строк',
            ),
        );
        expect(error.code).toBe(GOOGLE_SHEETS_ERROR.server);
        expect(egress.fetch).toHaveBeenCalledTimes(1);
    });

    it('сетевой сбой — код network', async () => {
        const { session, egress } = setup([jsonResponse(200, {})]);
        egress.fetch.mockRejectedValue(new Error('fetch failed'));
        const error = await failureOf(session.getSpreadsheet());
        expect(error.code).toBe(GOOGLE_SHEETS_ERROR.network);
        expect(egress.fetch).toHaveBeenCalledTimes(4);
    });

    it('2xx не JSON-объект (страница прокси, пустое тело) — bad_response, а не «листа нет»', async () => {
        const html = setup([
            new Response('<html>прокси</html>', { status: 200 }),
        ]);
        expect((await failureOf(html.session.getSpreadsheet())).code).toBe(
            GOOGLE_SHEETS_ERROR.badResponse,
        );
        const empty = setup([new Response('', { status: 200 })]);
        expect(
            (await failureOf(empty.session.batchGetValues(['x']))).code,
        ).toBe(GOOGLE_SHEETS_ERROR.badResponse);
    });

    it('ответ не той формы: нет листов, диапазонов меньше запрошенного, нет созданного листа', async () => {
        const noSheets = setup([
            jsonResponse(200, { properties: { title: 'x' } }),
        ]);
        expect((await failureOf(noSheets.session.getSpreadsheet())).code).toBe(
            GOOGLE_SHEETS_ERROR.badResponse,
        );
        const short = setup([
            jsonResponse(200, { valueRanges: [{ range: 'a' }] }),
        ]);
        expect(
            (await failureOf(short.session.batchGetValues(['a', 'b']))).code,
        ).toBe(GOOGLE_SHEETS_ERROR.badResponse);
        const noReply = setup([jsonResponse(200, { replies: [{}] })]);
        expect(
            (await failureOf(noReply.session.addSheet({ title: 'Л' }))).code,
        ).toBe(GOOGLE_SHEETS_ERROR.badResponse);
    });

    it('таймаут: чтение и запись значений — 60 с, не идемпотентный batchUpdate — 190 с', async () => {
        const timeout = jest.spyOn(AbortSignal, 'timeout');
        const { session } = setup([
            jsonResponse(200, { valueRanges: [{ range: 'a' }] }),
            jsonResponse(200, { replies: [] }),
        ]);
        await session.batchGetValues(['a']);
        await session.batchUpdate([], 'правка');
        expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([60_000, 190_000]);
        timeout.mockRestore();
    });
});
