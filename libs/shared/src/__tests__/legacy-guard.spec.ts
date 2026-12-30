import { resolve } from 'node:path';
import { LEGACY_EXCEPTIONS } from './legacy-allowlist';
import { findLegacyHits, isLegacyLine } from './legacy-scan';

const ROOT = resolve(__dirname, '../../../..');

const isAllowed = (file: string): boolean =>
    LEGACY_EXCEPTIONS.some(({ path }) =>
        path.endsWith('/') ? file.startsWith(path) : file === path,
    );

describe('старые серверы не возвращаются в код', () => {
    it('обращения есть только в согласованных местах', () => {
        const unexpected = findLegacyHits(ROOT)
            .filter(({ file }) => !isAllowed(file))
            .map(({ file, line, text }) => `${file}:${line} ${text}`);

        expect(unexpected).toEqual([]);
    });

    it.each([
        "const url = 'https://back.april-app.ru/api';",
        "const url = 'https://april-online.ru/api';",
        "import { APIOnlineClient } from '@lib/online';",
        "import { PortalService } from '@lib/portal-lib/portal';",
        "const url = config.get('API_ONLINE_URL');",
    ])('замечает %s', line => {
        expect(isLegacyLine(line)).toBe(true);
    });

    it.each([
        "const logs = 'https://log.back.april-app.ru';",
        "const api = 'https://api.back.april-app.ru';",
        "import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';",
        "import { AdminPortalService } from './services/portal.service';",
        '// раньше ходили на back.april-app.ru',
        ' * Заменяет garant-app.ru/api/konstructor',
    ])('не путает с новым или с комментарием: %s', line => {
        expect(isLegacyLine(line)).toBe(false);
    });
});
