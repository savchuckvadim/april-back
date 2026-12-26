import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { VendorSettingsService } from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import { MAIL_SETTING_KEYS } from '@lib/vendor-settings';
import { VendorSettingsController } from '../vendor-settings.controller';

describe('общая ручка настроек и почта', () => {
    it.each(MAIL_SETTING_KEYS)('%s отдельно не сохраняется', async key => {
        const save = jest.fn();
        const controller = new VendorSettingsController(
            { save } as unknown as VendorSettingsService,
            {} as never,
            {} as never,
            {} as never,
        );

        const failure = controller.update(key, { value: 'x' });

        await expect(failure).rejects.toBeInstanceOf(UserInputException);
        await expect(failure).rejects.toThrow(
            'Почта сохраняется целиком: Настройки → Почта',
        );
        expect(save).not.toHaveBeenCalled();
    });
});
