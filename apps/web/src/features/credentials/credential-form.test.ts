import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/lib/api';
import { credentialBody } from './credential-form';
import { deleteErrorMessage } from './credentials-page';

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe('credentialBody', () => {
  it('sends every field when creating', () => {
    expect(
      credentialBody(
        'smtp',
        form({
          name: ' Mail ',
          host: 'smtp.example.com',
          port: '587',
          password: 'pw',
          secure: 'on',
        }),
        false,
      ),
    ).toEqual({
      name: 'Mail',
      data: {
        host: 'smtp.example.com',
        port: '587',
        secure: true,
        username: '',
        password: 'pw',
        fromAddress: '',
      },
    });
  });

  it('sends only typed fields when editing, so stored values are kept', () => {
    expect(credentialBody('smtp', form({ name: 'Mail', host: 'mail.example.com' }), true)).toEqual({
      name: 'Mail',
      data: { host: 'mail.example.com' },
    });
    expect(credentialBody('smtp', form({ name: 'Mail', secure: 'false' }), true).data).toEqual({
      secure: false,
    });
  });
});

it('names the workflows that block a delete', () => {
  const error = new ApiRequestError(409, 'CREDENTIAL_IN_USE', 'In use', {
    workflows: [{ workflowId: '1', name: 'Orders' }],
  });
  expect(deleteErrorMessage(error)).toContain('Still used by: Orders.');
});
