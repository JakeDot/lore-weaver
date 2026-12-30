// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountSettingsModal } from '../../src/components/AccountSettingsModal';

const signInWithEmail = vi.fn().mockResolvedValue(undefined);
const registerWithEmail = vi.fn().mockResolvedValue(undefined);

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    databaseConfigured: true,
    user: null,
    isAdmin: false,
    isSigningIn: false,
    authError: null,
    userSettings: null,
    syncError: null,
    signInWithEmail,
    registerWithEmail,
    signOutUser: vi.fn(),
    updateUserSettings: vi.fn(),
    clearAuthError: vi.fn(),
  }),
}));

vi.mock('../../src/hooks/useAvailableModels', () => ({
  useAvailableModels: () => ({
    models: [],
    isRefreshing: false,
    refreshModels: vi.fn(),
  }),
}));

describe('AccountSettingsModal auth form isolation', () => {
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
