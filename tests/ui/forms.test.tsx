import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReportForm } from '@/components/report-form';
import { EvidenceForm } from '@/components/evidence-form';

const refresh = vi.fn();
const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh }),
}));

beforeEach(() => {
  refresh.mockClear();
  push.mockClear();
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => 'investio_csrf=test-token',
  });
});

describe('the report form keeps its promises on screen', () => {
  // These three sentences are the whole contract of the reporting system, written where the
  // person filing can read them. They are the part most likely to be quietly dropped by
  // somebody tidying up the copy.

  it('says the reported person will not be told', () => {
    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);

    expect(screen.getByText(/will\s+not be told/i)).toBeInTheDocument();
    // And why, because "we hide it" with no reason reads as an excuse.
    expect(screen.getByText(/only useful response available to them would be to/i)).toBeInTheDocument();
  });

  it('says the reporter will be told the outcome', () => {
    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);

    expect(screen.getByText(/You will be told what happened/i)).toBeInTheDocument();
    // Including a dismissal, which is the case people assume means "ignored".
    expect(screen.getByText(/looked and it was fine/i)).toBeInTheDocument();
  });

  it('says you cannot report yourself, rather than letting the server refuse', () => {
    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);

    // Being told up front is fairer than composing a paragraph and then being rejected.
    expect(screen.getByText(/cannot report something you posted yourself/i)).toBeInTheDocument();
  });

  it('will not submit a description too short for a reviewer to act on', async () => {
    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('What happened'), 'bad');
    const button = screen.getByRole('button', { name: /file this report/i });

    expect(button).toBeDisabled();
    expect(screen.getByText(/a little more detail/i)).toBeInTheDocument();
  });

  it('asks about the behaviour rather than the person', () => {
    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);
    expect(
      screen.getByPlaceholderText(/describe the behaviour rather than the person/i),
    ).toBeInTheDocument();
  });

  it('sends the CSRF token with the report', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);
    await user.type(
      screen.getByLabelText('What happened'),
      'Repeated aggressive messages after I asked them to stop.',
    );
    await user.click(screen.getByRole('button', { name: /file this report/i }));

    const [, init] = fetchMock.mock.calls[0]!;
    expect((init.headers as Record<string, string>)['x-csrf-token']).toBe('test-token');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ targetType: 'MESSAGE', targetId: 'm1', reason: 'ABUSE' });
  });

  it('shows what the server refused and why', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: () =>
        Promise.resolve({
          error: { message: 'A message can only be reported by somebody in its conversation.' },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);
    await user.type(
      screen.getByLabelText('What happened'),
      'A message I can describe but was not part of.',
    );
    await user.click(screen.getByRole('button', { name: /file this report/i }));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      /only be reported by somebody in its conversation/i,
    );
  });

  it('does not pretend a report was filed when the network failed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const user = userEvent.setup();

    render(<ReportForm targetType="MESSAGE" targetId="m1" targetLabel="this message" />);
    await user.type(
      screen.getByLabelText('What happened'),
      'Something happened that I would like somebody to look at.',
    );
    await user.click(screen.getByRole('button', { name: /file this report/i }));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      /Nothing was filed/i,
    );
    expect(push).not.toHaveBeenCalled();
  });
});

describe('the evidence form does not offer controls the API has no field for', () => {
  it('has no strength control', () => {
    render(<EvidenceForm skills={[]} projects={[]} />);
    // A claimant who could set the strength of their own evidence would make the whole
    // verification layer decorative.
    expect(screen.queryByLabelText(/strength/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/strength/i)).not.toBeInTheDocument();
  });

  it('has no status picker', () => {
    render(<EvidenceForm skills={[]} projects={[]} />);
    expect(screen.queryByLabelText(/status|verification level/i)).not.toBeInTheDocument();
  });

  it('says attaching is not the same as asking for a check', () => {
    render(<EvidenceForm skills={[]} projects={[]} />);
    // The record exists before anybody has looked at it, and conflating the two states is
    // how a self-reported claim ends up described as verified.
    expect(screen.getByText(/does not ask anybody to check it yet/i)).toBeInTheDocument();
  });

  it('confirms an attach without implying it was verified', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(
      <EvidenceForm
        skills={[{ id: 's1', label: 'Python', subjectType: 'USER_SKILL' }]}
        projects={[]}
      />,
    );
    await user.selectOptions(screen.getByLabelText('About'), 's1');
    await user.type(screen.getByLabelText('What it shows'), 'Built the ingestion pipeline');
    await user.click(screen.getByRole('button', { name: 'Attach' }));

    const status = await screen.findByRole('status', {}, { timeout: 5000 });
    expect(status).toHaveTextContent(/self-reported until a reviewer looks at it/i);
  });

  it('refuses to send without choosing what it is about', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(
      <EvidenceForm
        skills={[{ id: 's1', label: 'Python', subjectType: 'USER_SKILL' }]}
        projects={[]}
      />,
    );
    await user.type(screen.getByLabelText('What it shows'), 'Something');
    await user.click(screen.getByRole('button', { name: 'Attach' }));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      /choose what this evidence is about/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clears the form after a successful attach, and says so', async () => {
    // Regression: `event.currentTarget` is null after the first `await`, so resetting the
    // form afterwards threw. Inside the try/catch that turned a successful attach into
    // "could not reach the server" - the form reporting failure for work it had done.
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(
      <EvidenceForm
        skills={[{ id: 's1', label: 'Python', subjectType: 'USER_SKILL' }]}
        projects={[]}
      />,
    );
    await user.selectOptions(screen.getByLabelText('About'), 's1');
    await user.type(screen.getByLabelText('What it shows'), 'Built the ingestion pipeline');
    await user.click(screen.getByRole('button', { name: 'Attach' }));

    expect(await screen.findByRole('status', {}, { timeout: 5000 })).toBeInTheDocument();
    // No spurious error alongside the success message.
    expect(screen.queryByRole('alert')).toHaveTextContent('');
    expect(screen.getByLabelText('What it shows')).toHaveValue('');
  });
});