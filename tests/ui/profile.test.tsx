import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrivacyControls, ProfileEditor } from '@/components/profile-editor';

const refresh = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
}));

beforeEach(() => {
  refresh.mockClear();
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => 'investio_csrf=test-token',
  });
});

const SECTIONS = [
  { section: 'IDENTITY', visibility: 'PUBLIC' },
  { section: 'EXPERIENCE', visibility: 'PRIVATE' },
  { section: 'CONTACT', visibility: 'PRIVATE' },
  { section: 'CONNECTIONS', visibility: 'PUBLIC' },
];

describe('privacy controls say what they actually do', () => {
  it('explains what each section reveals', () => {
    render(<PrivacyControls sections={SECTIONS} />);

    // Somebody should be able to make this decision without opening the section to find out
    // what is in it.
    expect(screen.getByText(/Your name, headline, bio, location and links\./)).toBeInTheDocument();
    expect(screen.getByText(/Roles you have held and the organisations that employed you\./)).toBeInTheDocument();
  });

  it('does not present CONNECTIONS as visible when nothing else can see it', () => {
    render(<PrivacyControls sections={SECTIONS} />);

    // An unimplemented audience rendered as "everyone" is a privacy bug wearing a feature's
    // clothes. The toggle says Public because the stored value is, and the copy says what
    // that actually means today.
    expect(
      screen.getByText(/there is no connections graph, and showing it to everyone would be a bug/i),
    ).toBeInTheDocument();
  });

  it('says contact is private by default and never public', () => {
    render(<PrivacyControls sections={SECTIONS} />);
    expect(
      screen.getByText(/Private by default and never part of a public profile/i),
    ).toBeInTheDocument();
  });

  it('shows the current state in words, not only as a colour', () => {
    render(<PrivacyControls sections={SECTIONS} />);

    const row = (section: string) => {
      const item = screen.getByText(section).closest('li');
      if (!item) throw new Error(`no row for ${section}`);
      return within(item);
    };

    expect(
      row('identity').getByRole('button', { name: /currently visible to anyone/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      row('experience').getByRole('button', { name: /currently visible only to you/ }),
    ).toHaveAttribute('aria-pressed', 'false');
  });

  it('flips a section when pressed', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<PrivacyControls sections={SECTIONS} />);
    const identityRow = screen.getByText('identity').closest('li')!;
    await user.click(within(identityRow).getByRole('button'));

    const [, init] = fetchMock.mock.calls[0]!;
    expect((init.headers as Record<string, string>)['x-csrf-token']).toBe('test-token');
    const body = JSON.parse(init.body as string);
    expect(body.sections[0]).toEqual({ section: 'IDENTITY', visibility: 'PRIVATE' });
  });

  it('flips a private section back to public', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<PrivacyControls sections={SECTIONS} />);
    const experienceRow = screen.getByText('experience').closest('li')!;
    await user.click(within(experienceRow).getByRole('button'));

    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.sections[0]).toEqual({ section: 'EXPERIENCE', visibility: 'PUBLIC' });
  });
});

describe('the profile editor', () => {
  it('says plainly that what you write is your own claim', () => {
    render(<ProfileEditor defaults={{ headline: '', bio: '', location: '', currentFocus: '' }} />);

    // The editor is where somebody types words about themselves. The words around the box
    // are what stops them reading it as a place to enter verified facts.
    expect(
      screen.getByText(/This is your own description of yourself/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nothing here is checked until somebody else/i)).toBeInTheDocument();
  });

  it('starts from what is already saved', () => {
    render(
      <ProfileEditor
        defaults={{ headline: 'Accessibility engineer', bio: '', location: '', currentFocus: '' }}
      />,
    );
    expect(screen.getByLabelText('Headline')).toHaveValue('Accessibility engineer');
  });

  it('confirms a save without implying the content became verified', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<ProfileEditor defaults={{ headline: '', bio: '', location: '', currentFocus: '' }} />);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const confirmation = await screen.findByRole('status', {}, { timeout: 5000 });
    // "Saved" alone would let somebody close the tab thinking something changed about their
    // standing. It did not.
    expect(confirmation).toHaveTextContent(/Still self-reported/i);
  });

  it('reports a save failure rather than showing success', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: { message: 'That headline is too long.' } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<ProfileEditor defaults={{ headline: '', bio: '', location: '', currentFocus: '' }} />);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      'That headline is too long.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});