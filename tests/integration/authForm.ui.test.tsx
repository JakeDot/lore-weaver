// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountSettingsModal } from '../../src/components/AccountSettingsModal';

const mocks = vi.hoisted(() => ({
  signedIn: false,
  user: {
    uid: 'user-1',
    email: 'user@example.com',
    displayName: 'Reader',
    photoURL: 'https://example.com/google-avatar.png',
  },
  userSettings: {
    uid: 'user-1',
    email: 'user@example.com',
    displayName: 'Reader',
    preferredModel: 'gemini-4-hydrogen',
    thinkingLevel: 'HIGH',
    preferredVoice: 'Charon',
    autoPlayNarration: false,
    allowedModels: [] as string[],
  },
  updateUserSettings: vi.fn().mockResolvedValue(undefined),
  apiRequest: vi.fn().mockResolvedValue({
    media: { url: '/api/media/0123456789abcdef01234567' },
  }),
  processUploadedIllustration: vi.fn().mockResolvedValue({
    dataUrl: 'data:image/webp;base64,dGVzdA==',
  }),
}));

const signInWithEmail = vi.fn().mockResolvedValue(undefined);
const registerWithEmail = vi.fn().mockResolvedValue(undefined);

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    databaseConfigured: true,
    user: mocks.signedIn ? mocks.user : null,
    isAdmin: false,
    isSigningIn: false,
    authError: null,
    userSettings: mocks.signedIn ? mocks.userSettings : null,
    syncError: null,
    signInWithEmail,
    registerWithEmail,
    signOutUser: vi.fn(),
    updateUserSettings: mocks.updateUserSettings,
    clearAuthError: vi.fn(),
  }),
}));

vi.mock('../../src/utils/api', () => ({
  apiRequest: mocks.apiRequest,
}));

vi.mock('../../src/utils/imageUpload', () => ({
  processUploadedIllustration: mocks.processUploadedIllustration,
}));

vi.mock('../../src/hooks/useAvailableModels', () => ({
  useAvailableModels: () => ({
    models: [],
    isRefreshing: false,
    refreshModels: vi.fn(),
  }),
}));

describe('AccountSettingsModal auth form isolation', () => {
  it('uploads a profile picture and saves its server media URL', async () => {
    mocks.signedIn = true;
    mocks.apiRequest.mockClear();
    mocks.updateUserSettings.mockClear();
    const { unmount } = render(
      <AccountSettingsModal
        isOpen
        onClose={vi.fn()}
        username="Reader"
        onChangeUsername={vi.fn()}
        modelConfig={{ model: 'gemini-4-hydrogen', thinkingLevel: 'HIGH' }}
        onChangeModelConfig={vi.fn()}
      />,
    );

    const image = new File(['picture'], 'profile.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Choose profile picture'), {
      target: { files: [image] },
    });

    await waitFor(() => {
      expect(mocks.apiRequest).toHaveBeenCalledWith(
        'POST',
        '/api/media',
        expect.objectContaining({
          dataUrl: 'data:image/webp;base64,dGVzdA==',
          filename: 'profile.png',
          kind: 'upload',
        }),
      );
      expect(mocks.updateUserSettings).toHaveBeenCalledWith({
        customPhotoURL: '/api/media/0123456789abcdef01234567',
      });
    });
    expect(await screen.findByText('Profile picture updated.')).toBeInTheDocument();
    unmount();
    mocks.signedIn = false;
  });

  it('does not nest AuthCredentialsForm inside another form and rejects empty password sign-in', async () => {
    const onChangeUsername = vi.fn();
    const { container } = render(
      <AccountSettingsModal
        isOpen={true}
        onClose={vi.fn()}
        username="Reader"
        onChangeUsername={onChangeUsername}
        modelConfig={{ model: 'gemini-4-hydrogen', thinkingLevel: 'HIGH' }}
        onChangeModelConfig={vi.fn()}
      />,
    );

    // Nested <form> elements are invalid HTML and previously hijacked Sign In clicks
    const nestedForms = container.querySelectorAll('form form');
    expect(nestedForms.length).toBe(0);

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'admin@example.com' },
    });
    const signInButtons = screen.getAllByRole('button', { name: 'Sign In' });
    // Second "Sign In" button is the form submit button
    fireEvent.click(signInButtons[signInButtons.length - 1]);

    expect(await screen.findByRole('alert')).toHaveTextContent('Please enter your password.');
    expect(signInWithEmail).not.toHaveBeenCalled();
    expect(onChangeUsername).not.toHaveBeenCalled();
    expect(screen.queryByText(/Account username and profile saved/i)).not.toBeInTheDocument();

    // Whitespace-only password is also rejected
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: '     ' },
    });
    fireEvent.click(signInButtons[signInButtons.length - 1]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Please enter your password.');
    expect(signInWithEmail).not.toHaveBeenCalled();
  });
});
