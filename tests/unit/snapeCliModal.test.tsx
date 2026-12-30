import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SnapeCliModal } from '../../src/components/SnapeCliModal';

const UNIX_SCRIPT = '#!/bin/sh\necho "hello unix"\n';
const WINDOWS_SCRIPT = '@echo off\r\necho hello windows\r\n';

describe('SnapeCliModal', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/snape.sh' || url === '/snape') {
          return new Response(UNIX_SCRIPT, {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
        if (url === '/snape.cmd') {
          return new Response(WINDOWS_SCRIPT, {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
        return new Response('Not found', { status: 404 });
      }),
    );

    URL.createObjectURL = vi.fn(() => 'blob:mock-snape');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('does not render when closed', () => {
    render(<SnapeCliModal isOpen={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog', { name: 'Snape CLI' })).not.toBeInTheDocument();
  });

  it('fetches /snape.sh, displays it in the code editor, switches to /snape.cmd, and handles download and close', async () => {
    const onClose = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<SnapeCliModal isOpen onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Snape CLI' });
    expect(dialog).toBeInTheDocument();

    const editor = await screen.findByLabelText('Snape CLI script editor');
    expect(editor).toHaveValue(UNIX_SCRIPT);

    fireEvent.click(screen.getByRole('button', { name: 'Download snape.sh' }));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Switch to Windows script (HTML <textarea>.value normalizes CRLF to LF)
    const normalizedWindowsScript = WINDOWS_SCRIPT.replace(/\r\n/g, '\n');
    fireEvent.click(screen.getByRole('tab', { name: 'snape.cmd (Windows)' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Snape CLI script editor')).toHaveValue(
        normalizedWindowsScript,
      );
    });

    // Downloading snape.cmd restores CRLF line endings in the Blob
    const createObjectURLSpy = vi.mocked(URL.createObjectURL);
    fireEvent.click(screen.getByRole('button', { name: 'Download snape.cmd' }));
    expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
    const windowsBlob = createObjectURLSpy.mock.calls[1][0] as Blob;
    expect(await windowsBlob.text()).toBe(WINDOWS_SCRIPT);

    // Editing shows Reset button and restores original content when clicked
    fireEvent.change(screen.getByLabelText('Snape CLI script editor'), {
      target: { value: '@echo off\necho edited\n' },
    });
    const resetButton = screen.getByRole('button', { name: 'Reset' });
    fireEvent.click(resetButton);
    expect(screen.getByLabelText('Snape CLI script editor')).toHaveValue(
      normalizedWindowsScript,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows an error state with retry if fetching the script fails', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('Server error', { status: 500 }))
      .mockResolvedValueOnce(new Response(UNIX_SCRIPT, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    render(<SnapeCliModal isOpen onClose={vi.fn()} />);

    expect(await screen.findByText(/HTTP 500/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByLabelText('Snape CLI script editor')).toHaveValue(UNIX_SCRIPT);
  });
});
