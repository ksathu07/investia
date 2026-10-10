import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SearchForm } from '@/components/search-form';
import { AppShell, PublicShell } from '@/components/shell';

const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

beforeEach(() => {
  push.mockClear();
});

describe('the search box', () => {
  it('is a real form, so search works without JavaScript', () => {
    render(<SearchForm initialQuery="" />);
    // A GET form means the URL is shareable and the query is not trapped in memory.
    expect(screen.getByRole('search')).toBeInTheDocument();
  });

  it('puts the query in the URL', async () => {
    const user = userEvent.setup();
    render(<SearchForm initialQuery="" />);

    await user.type(screen.getByRole('searchbox'), 'accessibility');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    expect(push).toHaveBeenCalledWith('/search?q=accessibility');
  });

  it('includes the type filter when one is chosen', async () => {
    const user = userEvent.setup();
    render(<SearchForm initialQuery="python" initialType="people" />);

    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(push).toHaveBeenCalledWith('/search?q=python&type=people');
  });

  it('starts from the query it was given', () => {
    // Coming back from a shared URL should show the same query, not an empty box.
    render(<SearchForm initialQuery="double entry" />);
    expect(screen.getByRole('searchbox')).toHaveValue('double entry');
  });

  it('offers no verified-only filter', () => {
    render(<SearchForm initialQuery="" />);
    const options = screen.getAllByRole('option').map((o) => o.textContent?.toLowerCase());

    // The most natural control to add to this page, and the one that inverts the product's
    // central claim. Its absence is deliberate, so the test pins it.
    expect(options.join(' ')).not.toMatch(/verified/);
  });
});

describe('the public shell advertises nothing', () => {
  it('shows no signed-in navigation to a stranger', () => {
    render(
      <PublicShell>
        <p>profile</p>
      </PublicShell>,
    );

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    // A public page carrying Messages, Notifications and a moderation queue advertises the
    // existence of things a stranger has no access to.
    expect(nav.textContent).not.toMatch(/messages|notifications|dashboard|opportunities/i);
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('still offers a skip link through the document structure', () => {
    render(
      <PublicShell>
        <p>profile</p>
      </PublicShell>,
    );
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });

  it('gives the signed-in shell a main landmark too', () => {
    render(
      <AppShell displayName="Ada" active="dashboard">
        <p>content</p>
      </AppShell>,
    );
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });
});