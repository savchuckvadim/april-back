import { Logger } from '@nestjs/common';
import axios from 'axios';
import type { InitSupplyDto } from '../dto/init-supply.dto';
import type { SupplyReportDto } from '../dto/supply-fields/supply-fields.dto';
import { InitSupplyFileService } from '../services/file/init-supply-file.service';

jest.mock('axios');
const mockedGet = axios.get as jest.MockedFunction<typeof axios.get>;
const mockedAxios = jest.mocked(axios);

/**
 * Имя файла отчёта для поля RPA «Текущий отчёт о поставке».
 * Ссылка Nest — `/api/files/<iv:data>`: хвост URL не имя файла (gsr, 17.11.2026).
 */
describe('InitSupplyFileService.downloadFileAndConvertToBase64', () => {
    const service = new InitSupplyFileService();
    const content = Buffer.from('docx-bytes');
    // так res.download (content-disposition) подписывает кириллическое имя
    const disposition =
        'attachment; filename="?????_?_???????_3393eac1.docx"; filename*=UTF-8\'\'%D0%9E%D1%82%D1%87%D0%B5%D1%82_%D0%BE_%D0%BF%D1%80%D0%BE%D0%B4%D0%B0%D0%B6%D0%B5_3393eac1.docx';

    beforeEach(() => mockedGet.mockReset());

    it('ссылка Nest с токеном: имя из Content-Disposition, содержимое как есть', async () => {
        mockedGet.mockResolvedValue({
            data: content,
            headers: { 'content-disposition': disposition },
        });

        const [name, base64] = await service.downloadFileAndConvertToBase64(
            'https://api.konstructor.april-app.ru/api/files/b95e35d8:9b8ecb83',
        );

        expect(name).toBe('Отчет_о_продаже_3393eac1.docx');
        expect(Buffer.from(base64, 'base64').toString()).toBe('docx-bytes');
    });

    it('без заголовка — по-старому хвост URL (ссылки Laravel кончались именем)', async () => {
        mockedGet.mockResolvedValue({ data: content, headers: {} });

        const [name] = await service.downloadFileAndConvertToBase64(
            'https://garant-app.ru/file-supply-report/x/%D0%9E%D1%82%D1%87%D0%B5%D1%82.docx',
        );

        expect(name).toBe('Отчет.docx');
    });

    it('явное имя сильнее заголовка', async () => {
        mockedGet.mockResolvedValue({
            data: content,
            headers: { 'content-disposition': disposition },
        });

        const [name] = await service.downloadFileAndConvertToBase64(
            'https://api.konstructor.april-app.ru/api/files/t',
            'Свой.docx',
        );

        expect(name).toBe('Свой.docx');
    });
});

/**
 * Договор и счёт формы «Поставка»: откуда берётся файл для заявки RPA и для
 * сервисной сделки (облегчённая передача).
 */
describe('InitSupplyFileService.resolveFormFile', () => {
    const service = new InitSupplyFileService();
    const item = (value: unknown) =>
        ({
            code: 'current_contract',
            name: 'Договор',
            value,
        }) as unknown as SupplyReportDto;
    const dto = {
        domain: 'gsr.bitrix24.ru',
        files: [
            {
                code: 'current_contract',
                filename: 'Договор.pdf',
                base64: 'RA==',
            },
        ],
    } as unknown as InitSupplyDto;

    beforeEach(() => {
        mockedGet.mockReset();
        mockedGet.mockImplementation(url =>
            Promise.resolve({
                data: Buffer.from('pdf'),
                headers: {
                    'content-disposition': `attachment; filename="${url.includes('/rest/') ? 'смарт.pdf' : 'сделка.pdf'}"`,
                },
            }),
        );
    });

    it.each([
        [
            'файл смарта',
            { urlMachine: 'https://gsr.bitrix24.ru/rest/file' },
            'смарт.pdf',
        ],
        ['файл, уже лежащий в сделке', { downloadUrl: '/f/1' }, 'сделка.pdf'],
        ['приложенный менеджером', null, 'Договор.pdf'],
    ])('%s', async (_label, value, expected) => {
        const file = await service.resolveFormFile(item(value), dto);

        expect(file?.[0]).toBe(expected);
    });

    it('файла нет нигде: null', async () => {
        expect(
            await service.resolveFormFile(item(null), {
                ...dto,
                files: [],
            }),
        ).toBeNull();
    });
});

/**
 * Договор и счёт по ссылкам из сделки и смарта. В ссылке временный ключ
 * доступа, он истекает: заявка создаётся в любом случае, а ключ не выходит ни
 * в лог, ни в ответ.
 */
describe('InitSupplyFileService.resolveFormFiles', () => {
    const SECRET = 'auth=secret-token';
    const SMART_URL = `https://gsr.bitrix24.ru/rest/file?${SECRET}`;
    const DEAL_URL = `/bitrix/show_file.php?${SECRET}`;
    const service = new InitSupplyFileService();
    let warn: jest.SpyInstance;

    const dtoWith = (
        value: unknown,
        files: InitSupplyDto['files'] = [],
    ): InitSupplyDto =>
        ({
            domain: 'gsr.bitrix24.ru',
            dealId: 35018,
            files,
            supplyReport: [
                {
                    code: 'current_contract',
                    name: 'Текущий договор',
                    type: 'file',
                    value,
                },
                { code: 'contract_number', type: 'string', value: '15' },
            ],
        }) as unknown as InitSupplyDto;

    /** Ошибка axios: адрес с ключом лежит и в тексте, и в настройках запроса. */
    const axiosError = (over: Record<string, unknown>): Error =>
        Object.assign(new Error(`GET ${SMART_URL} failed`), {
            config: { url: SMART_URL },
            ...over,
        });
    const fileResponse = (headers: Record<string, string> = {}) => ({
        data: Buffer.from('pdf'),
        headers,
    });
    const uploaded = [
        {
            code: 'current_contract',
            filename: 'Приложенный.docx',
            base64: 'RA==',
        },
    ];

    beforeEach(() => {
        mockedGet.mockReset();
        mockedAxios.post.mockReset();
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    it.each([
        [
            'смарта',
            // так файл смарта приходит с фронта: ссылка сделки в нём пустая
            {
                id: 7,
                showUrl: '/show',
                downloadUrl: '',
                urlMachine: SMART_URL,
                name: 'Файл приложен',
            },
            SMART_URL,
        ],
        [
            'сделки',
            { id: 8, showUrl: '/show', downloadUrl: DEAL_URL },
            `https://gsr.bitrix24.ru${DEAL_URL}`,
        ],
    ])('файл %s скачан по ссылке', async (_label, value, url) => {
        mockedGet.mockResolvedValue(
            fileResponse({
                'content-disposition': 'attachment; filename="d.pdf"',
            }),
        );

        const result = await service.resolveFormFiles(dtoWith(value));

        expect(mockedGet.mock.calls.map(([requested]) => requested)).toEqual([
            url,
        ]);
        expect(result).toEqual({
            files: [
                {
                    code: 'current_contract',
                    value: ['d.pdf', Buffer.from('pdf').toString('base64')],
                    isLinked: true,
                },
            ],
            warnings: [],
        });
    });

    it.each([
        ['Договор 15.pdf', 'Договор 15.pdf'],
        ['Договор № 15.11', 'Текущий договор.docx'],
        ['Текущий договор', 'Текущий договор.docx'],
        [undefined, 'Текущий договор.docx'],
    ])(
        'портал не прислал имя, в значении «%s»: файл называется «%s»',
        async (name, expected) => {
            mockedGet.mockResolvedValue(fileResponse());

            for (const link of [
                { urlMachine: SMART_URL },
                { downloadUrl: DEAL_URL },
            ]) {
                const { files } = await service.resolveFormFiles(
                    dtoWith({ ...link, name }),
                );
                expect(files[0].value[0]).toBe(expected);
            }
        },
    );

    it.each([
        ['чужой сервер', { urlMachine: 'https://evil.test/file' }],
        ['внутренний адрес', { urlMachine: 'http://169.254.169.254/latest' }],
        ['чужой сервер без протокола', { downloadUrl: '//evil.test/file' }],
        [
            'портал в имени чужого',
            { downloadUrl: 'https://gsr.bitrix24.ru.evil.test/' },
        ],
        [
            'портал в логине',
            { downloadUrl: 'https://gsr.bitrix24.ru@evil.test/' },
        ],
        [
            'портал без шифрования',
            { downloadUrl: 'http://gsr.bitrix24.ru/file' },
        ],
    ])(
        'ссылка ведёт не на портал (%s): сервер её не открывает',
        async (_label, value) => {
            const result = await service.resolveFormFiles(dtoWith(value));

            expect(mockedGet).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(result.files).toEqual([]);
            expect(result.warnings[0]).toContain('ссылка ведёт не на портал');
        },
    );

    it('файл в поле есть, а ссылки на него нет: причина в ответе', async () => {
        const value = { id: 7, showUrl: '/show', downloadUrl: '' };

        const missing = await service.resolveFormFiles(dtoWith(value));
        expect(missing.files).toEqual([]);
        expect(missing.warnings[0]).toContain('нет ссылки на файл');

        const replaced = await service.resolveFormFiles(
            dtoWith(value, uploaded),
        );
        expect(replaced.files[0].value[0]).toBe('Приложенный.docx');
        expect(replaced.warnings).toEqual([]);
    });

    it('битая кодировка имени: берётся обычное имя, без него запасное', async () => {
        for (const [disposition, expected] of [
            [
                'attachment; filename="d.pdf"; filename*=utf-8\'\'%E0%A4%A',
                'd.pdf',
            ],
            ["attachment; filename*=utf-8''%E0%A4%A", 'Текущий договор.docx'],
        ]) {
            mockedGet.mockResolvedValue(
                fileResponse({ 'content-disposition': disposition }),
            );
            const { files } = await service.resolveFormFiles(
                dtoWith({ urlMachine: SMART_URL }),
            );
            expect(files[0].value[0]).toBe(expected);
        }
    });

    it('портал отказал на GET: файл забран по POST', async () => {
        mockedGet.mockRejectedValue(axiosError({ response: { status: 405 } }));
        mockedAxios.post.mockResolvedValue(
            fileResponse({
                'content-disposition': 'attachment; filename="d.pdf"',
            }),
        );

        const result = await service.resolveFormFiles(
            dtoWith({ downloadUrl: DEAL_URL }),
        );

        expect(result.files[0].value[0]).toBe('d.pdf');
        expect(result.warnings).toEqual([]);
    });

    it('портал молчит: второго запроса нет', async () => {
        mockedGet.mockRejectedValue(axiosError({ code: 'ECONNABORTED' }));

        await service.resolveFormFiles(dtoWith({ downloadUrl: DEAL_URL }));

        expect(mockedGet).toHaveBeenCalledTimes(1);
        expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it.each([
        ['ключ истёк', { response: { status: 403 } }, 'кодом 403'],
        ['портал молчит', { code: 'ECONNABORTED' }, 'ECONNABORTED'],
        ['неизвестная ошибка', {}, 'файл не прочитан'],
    ])(
        '%s: файл пропущен, причина в ответе и в логе без ссылки',
        async (_label, error, reason) => {
            mockedGet.mockRejectedValue(axiosError(error));

            const result = await service.resolveFormFiles(
                dtoWith({ urlMachine: SMART_URL }),
            );

            expect(result.files).toEqual([]);
            expect(result.warnings).toHaveLength(1);
            expect(result.warnings[0]).toContain('«Текущий договор»');
            expect(result.warnings[0]).toContain(reason);
            expect(warn).toHaveBeenCalledTimes(1);
            const written = JSON.stringify([result, warn.mock.calls]);
            expect(written).not.toContain('secret-token');
            expect(written).not.toContain('https://');
        },
    );

    it('вместо файла пришла страница входа с кодом 200: файлом она не становится', async () => {
        mockedGet.mockResolvedValue(
            fileResponse({ 'content-type': 'text/html; charset=UTF-8' }),
        );
        mockedAxios.post.mockResolvedValue(
            fileResponse({ 'content-type': 'application/json' }),
        );

        const result = await service.resolveFormFiles(
            dtoWith({ downloadUrl: DEAL_URL }),
        );

        expect(result.files).toEqual([]);
        expect(result.warnings[0]).toContain('страница портала');
    });

    it('не скачался, но приложен в форме: берётся приложенный, причина остаётся', async () => {
        mockedGet.mockRejectedValue(axiosError({ response: { status: 401 } }));

        const result = await service.resolveFormFiles(
            dtoWith({ urlMachine: SMART_URL }, uploaded),
        );

        expect(result.files).toEqual([
            {
                code: 'current_contract',
                value: ['Приложенный.docx', 'RA=='],
                isLinked: false,
            },
        ]);
        expect(result.warnings[0]).toContain('приложенный в форме');
    });

    it('ссылки в значении нет: порталу запросов не идёт', async () => {
        const result = await service.resolveFormFiles(dtoWith(null, uploaded));

        expect(result.files.map(file => file.value[0])).toEqual([
            'Приложенный.docx',
        ]);
        expect(result.warnings).toEqual([]);
        expect(mockedGet).not.toHaveBeenCalled();
    });

    it('облегчённая передача (resolveFormFile): причина ошибкой, без ссылки в тексте', async () => {
        mockedGet.mockRejectedValue(axiosError({ response: { status: 403 } }));
        const dto = dtoWith({ urlMachine: SMART_URL });

        await expect(
            service.resolveFormFile(dto.supplyReport[0], dto),
        ).rejects.toThrow('портал ответил кодом 403');
    });
});
