// @vitest-environment jsdom
import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CliDeviceAuthorization } from '../../src/components/CliDeviceAuthorization';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    databaseConfigured: true,
    user: { email: 'reader@example.com' },
  }),
}));

vi.mock('../../src/components/AuthCredentialsForm', () => ({
  AuthCredentialsForm: () => null,
}));

vi.mock('../../src/utils/api', () => ({ apiRequest }));

describe('CliDeviceAuthorization', () => {
  beforeEach(() => {
    apiRequest.mockReset().mockResolvedValue({});
    window.history.replaceState(null, '', '/cli/authorize?user_code=ABCD1234');
  });

  it('keeps the code in Strict Mode and authorizes it without leaving it in the URL', async () => {
    render(
      <StrictMode>
        <CliDeviceAuthorization />
      </StrictMode>,
    );

    expect(screen.getByText('ABCD1234')).toBeInTheDocument();
    expect(window.location.search).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Authorize Snape CLI' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith(
        'POST',
        '/api/auth/cli/device/authorize',
        { userCode: 'ABCD1234' },
      );
    });
    expect(await screen.findByText(/Snape CLI is authorized/)).toBeInTheDocument();
  });
});
