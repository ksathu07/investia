import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DecisionForm } from '@/components/decision-form';
import { SupportCampaignForm } from '@/components/support-campaign-form';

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

const okFetch = () =>
  vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

describe('a review decision mirrors the schema, not the reviewer wishes', () => {
  it('offers only the methods the reviewer actually holds', () => {
    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT', 'MENTOR']} />);

    const options = screen.getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
    expect(options).toEqual(['DOCUMENT', 'MENTOR']);
    // An organisation's standing is not a menu item for a mentor. Offering it would be
    // offering a decision the service will refuse.
    expect(options).not.toContain('ORGANIZATION');
  });

  it('says what level each method can reach, so nobody picks the ceiling by hand', () => {
    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT', 'MENTOR']} />);

    expect(screen.getByText(/document — can reach document verified/i)).toBeInTheDocument();
    expect(screen.getByText(/mentor — can reach mentor verified/i)).toBeInTheDocument();
    expect(screen.getByText(/set by the method, not chosen separately/i)).toBeInTheDocument();
  });

  it('sends a resulting level on an approval', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT']} />);
    await user.click(screen.getByLabelText(/I have checked it/));
    await user.click(screen.getByRole('button', { name: /record this decision/i }));

    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    // "Approved" without a level would be an approval of nothing, so the schema requires it
    // and the form sends it.
    expect(body).toMatchObject({ decision: 'APPROVED', resultingStatus: 'DOCUMENT_VERIFIED' });
  });

  it('sends no level on a rejection', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT']} />);
    await user.click(screen.getByLabelText(/I am not accepting it/));
    await user.type(screen.getByLabelText(/the person will read this/i), 'The document does not match.');
    await user.click(screen.getByRole('button', { name: /record this decision/i }));

    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    // A rejection that also named the level it would have been is two contradictory
    // decisions in one request, and the schema refuses it.
    expect(body.decision).toBe('REJECTED');
    expect(body).not.toHaveProperty('resultingStatus');
  });

  it('will not record a rejection with no reason', async () => {
    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT']} />);
    const user = userEvent.setup();

    await user.click(screen.getByLabelText(/I am not accepting it/));

    // "Not accepted" with nothing attached is a shrug, not a decision, and it gives the
    // person nothing to act on.
    expect(screen.getByRole('button', { name: /record this decision/i })).toBeDisabled();
    expect(screen.getByText(/gives the person nothing to act on/i)).toBeInTheDocument();
  });

  it('does not require a reason for an approval', () => {
    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT']} />);
    // Notes are optional when the answer is yes; forcing a reason would only collect
    // boilerplate.
    expect(screen.getByLabelText(/notes \(optional\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /record this decision/i })).not.toBeDisabled();
  });

  it('says a decision is permanent and attributed, before the click', () => {
    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT']} />);
    // The form is where a reviewer decides whether to click, so the consequence belongs here
    // rather than in a policy they have not been shown.
    expect(screen.getByText(/written to an append-only ledger under your name/i)).toBeInTheDocument();
    expect(screen.getByText(/cannot be edited/i)).toBeInTheDocument();
  });

  it('confirms without inviting an edit afterwards', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<DecisionForm submissionId="s1" allowedMethods={['DOCUMENT']} />);
    await user.click(screen.getByRole('button', { name: /record this decision/i }));

    const status = await screen.findByRole('status', {}, { timeout: 5000 });
    expect(status).toHaveTextContent(/cannot be edited afterwards/i);
  });
});

describe('the support campaign form states the compliance position', () => {
  it('says three times that this is not an investment', () => {
    render(<SupportCampaignForm />);

    expect(screen.getByText(/This is not an investment\./i)).toBeInTheDocument();
    expect(screen.getByText(/no equity, no return, no promise/i)).toBeInTheDocument();
    // And the part a creator actually needs to know before they plan on approving their own.
    expect(screen.getByText(/will not approve your own release/i)).toBeInTheDocument();
  });

  it('names what a reviewer will reject, before it is typed', () => {
    render(<SupportCampaignForm />);
    // The promise guard runs at creation and again at review. Saying what it refuses turns a
    // late 422 into something the creator could have avoided.
    expect(screen.getByText(/guaranteed returns/i)).toBeInTheDocument();
    expect(screen.getByText(/risk-free/i)).toBeInTheDocument();
  });

  it('has no field for a return, a percentage or a share', () => {
    render(<SupportCampaignForm />);
    const named = [...document.querySelectorAll('input, select, textarea')].map(
      (el) => el.getAttribute('name') ?? '',
    );

    // The schema cannot represent one either. A field here would be a promise the backend
    // silently drops.
    for (const forbidden of ['return', 'returns', 'percent', 'roi', 'dividend', 'share']) {
      expect(named).not.toContain(forbidden);
    }
  });

  it('calls the target a goal rather than a commitment', () => {
    render(<SupportCampaignForm />);
    expect(screen.getByText(/a goal, not a commitment/i)).toBeInTheDocument();
  });

  it('confirms creation without implying it is visible', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<SupportCampaignForm />);
    await user.type(screen.getByLabelText('Title'), 'An accessible ledger');
    await user.type(
      screen.getByLabelText(/what the support pays for/i),
      'Forty hours of work on an open-source double-entry ledger.',
    );
    await user.click(screen.getByRole('button', { name: /create campaign/i }));

    const status = await screen.findByRole('status', {}, { timeout: 5000 });
    // "Created" alone reads as "published", which is the opposite of what happened.
    expect(status).toHaveTextContent(/not visible yet/i);
    expect(status).toHaveTextContent(/risk disclosure is attached/i);
  });

  it('shows what the promise guard refused', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: () =>
        Promise.resolve({
          error: { message: 'This copy cannot be published as support: it promises a return.' },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<SupportCampaignForm />);
    await user.type(screen.getByLabelText('Title'), 'Invest in me');
    await user.type(
      screen.getByLabelText(/what the support pays for/i),
      'Guaranteed returns of 20% a month, completely risk-free.',
    );
    await user.click(screen.getByRole('button', { name: /create campaign/i }));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      /promises a return/i,
    );
  });
});