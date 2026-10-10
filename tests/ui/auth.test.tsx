import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthForm } from '@/components/auth-form';
import { AppShell } from '@/components/shell';

const push = vi.fn();
const refresh = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh }),
}));

/** Prime the CSRF cookie the way a browser would after visiting /api/auth/session. */
function setCsrfCookie(token = 'test-csrf-token'): void {
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => `investio_csrf=${token}`,
  });
}

function mockFetch(response: { ok: boolean; status: number; body?: unknown }) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status,
    json: () => Promise.resolve(response.body ?? {}),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  push.mockClear();
  refresh.mockClear();
  setCsrfCookie();
});

describe('signing in', () => {
  it('sends the CSRF token with the request', async () => {
    const fetchMock = mockFetch({ ok: true, status: 200, body: { data: {} } });
    const user = userEvent.setup();

    render(<AuthForm mode="login" />);
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'orbital-machinery-9271-vector');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0]!;
    // The token is useless without the HttpOnly session cookie, which is the whole point of
    // the double-submit pattern rather than a weakness in it.
    expect((init.headers as Record<string, string>)['x-csrf-token']).toBe('test-csrf-token');
  });

  it('goes to the dashboard on success', async () => {
    mockFetch({ ok: true, status: 200, body: { data: {} } });
    const user = userEvent.setup();

    render(<AuthForm mode="login" />);
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'orbital-machinery-9271-vector');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'));
  });

  it('shows what the server said, rather than a generic failure', async () => {
    mockFetch({
      ok: false,
      status: 401,
      body: { error: { message: 'That email and password combination was not recognised.' } },
    });
    const user = userEvent.setup();

    render(<AuthForm mode="login" />);
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password-here');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    // A form that always says "something went wrong" teaches people the form is broken, and
    // stops them reading the one message that could tell them what to fix.
    expect(
      await screen.findByRole('alert', {}, { timeout: 5000 }),
    ).toHaveTextContent('That email and password combination was not recognised.');
    expect(push).not.toHaveBeenCalled();
  });

  it('does not pretend a network failure was a validation failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    );
    const user = userEvent.setup();

    render(<AuthForm mode="login" />);
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'orbital-machinery-9271-vector');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      /could not reach the server/i,
    );
  });

  it('announces the failure to assistive technology', async () => {
    mockFetch({ ok: false, status: 422, body: { error: { message: 'Password too short.' } } });
    const user = userEvent.setup();

    render(<AuthForm mode="login" />);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
    // A failure that is only red is a failure a screen reader user never hears.
    expect(alert).toHaveAttribute('aria-live', 'assertive');
  });
});

describe('registering', () => {
  it('asks for the things a record needs, and explains why the password rule exists', () => {
    render(<AuthForm mode="register" />);

    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
    expect(screen.getByLabelText('A handle')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('minlength', '12');
    expect(screen.getByText(/at least 12 characters/i)).toBeInTheDocument();
  });

  it('asks for acceptance of what a claim is', () => {
    render(<AuthForm mode="register" />);
    // Not a terms-of-service checkbox. The text says what agreeing means.
    expect(
      screen.getByText(/does not assign me a score/i),
    ).toBeInTheDocument();
  });

  it('keeps help text out of the field name', () => {
    render(<AuthForm mode="register" />);

    // Nested inside the <label>, the help sentence becomes part of the accessible name and
    // a screen reader announces "A handle Letters, numbers and underscores" as the field
    // name. The test could not find the label by name until this was fixed.
    expect(screen.getByLabelText('A handle')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();

    // And the help is still associated with the field, just as a description.
    expect(screen.getByLabelText('A handle')).toHaveAccessibleDescription(
      /letters, numbers and underscores/i,
    );
  });

  it('sends the fields the API expects', async () => {
    const fetchMock = mockFetch({ ok: true, status: 201, body: { data: {} } });
    const user = userEvent.setup();

    render(<AuthForm mode="register" />);
    await user.type(screen.getByLabelText('Your name'), 'Ada Winterbourne');
    await user.type(screen.getByLabelText('A handle'), 'ada_w');
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'orbital-machinery-9271-vector');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create my profile' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body).toMatchObject({
      displayName: 'Ada Winterbourne',
      handle: 'ada_w',
      acceptTerms: true,
    });
  });

  it('does not send the password anywhere except the request that needs it', async () => {
    const fetchMock = mockFetch({ ok: true, status: 201, body: { data: {} } });
    const user = userEvent.setup();

    render(<AuthForm mode="register" />);
    await user.type(screen.getByLabelText('Your name'), 'Ada');
    await user.type(screen.getByLabelText('A handle'), 'ada');
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'orbital-machinery-9271-vector');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create my profile' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // Exactly one call, and it is the one that authenticates.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('the shell does not imply things that are not there', () => {
  it('offers nothing that ranks one person against another', () => {
    render(
      <AppShell displayName="Ada Winterbourne" active="dashboard">
        <p>content</p>
      </AppShell>,
    );

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    // A link called "Top 100" would undo the argument the rest of the product makes.
    expect(nav.textContent).not.toMatch(/top|rank|leaderboard|best|elite/i);
  });

  it('marks the current page for assistive technology', () => {
    render(
      <AppShell displayName="Ada" active="profile">
        <p>content</p>
      </AppShell>,
    );
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Profile');
  });

  it('shows an unread count, and only when there is one', () => {
    const { rerender } = render(
      <AppShell displayName="Ada" active="dashboard" unread={0}>
        <p>content</p>
      </AppShell>,
    );
    expect(screen.queryByText('unread')).not.toBeInTheDocument();

    rerender(
      <AppShell displayName="Ada" active="dashboard" unread={3}>
        <p>content</p>
      </AppShell>,
    );
    // The number alone reads as a ranking of importance; the word says what it counts.
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('unread')).toBeInTheDocument();
  });
});