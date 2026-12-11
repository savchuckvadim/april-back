import {
    APRIL_IMPORT_ORIGIN,
    buildImportOriginId,
    parseImportOrigin,
} from '../import-origin.const';

describe('метка импорта April', () => {
    it('ORIGIN_ID собирается и разбирается обратно в importId', () => {
        const originId = buildImportOriginId('a1b2', 17);
        expect(originId).toBe('a1b2:17');
        expect(
            parseImportOrigin(APRIL_IMPORT_ORIGIN.originatorId, originId),
        ).toBe('a1b2');
    });

    it('чужой ORIGINATOR_ID или пустой ORIGIN_ID — не наш импорт', () => {
        expect(parseImportOrigin('1c', 'a1b2:17')).toBeUndefined();
        expect(parseImportOrigin('april-import', '')).toBeUndefined();
        expect(parseImportOrigin('april-import', null)).toBeUndefined();
    });

    it('ORIGIN_ID без строки — целиком importId', () => {
        expect(parseImportOrigin('april-import', 'a1b2')).toBe('a1b2');
    });

    it('importId с разделителем запрещён', () => {
        expect(() => buildImportOriginId('a:b', 1)).toThrow();
    });
});
