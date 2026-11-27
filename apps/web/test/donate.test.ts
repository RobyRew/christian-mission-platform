import { describe, expect, test } from 'vitest';

import { donateForm } from '../src/donate.ts';

describe('the donate form', () => {
  test("posts to the provider's address exactly the two fields of a hosted button, in order", () => {
    expect(donateForm('TESTBUTTON0001')).toEqual({
      action: 'https://www.paypal.com/cgi-bin/webscr',
      fields: [
        { name: 'cmd', value: '_s-xclick' },
        { name: 'hosted_button_id', value: 'TESTBUTTON0001' },
      ],
    });
  });
});
