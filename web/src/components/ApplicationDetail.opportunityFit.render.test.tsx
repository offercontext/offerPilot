// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeMaterialKitHandoff } from '@/features/pilot/materialKitHandoff';
import type { Application } from '@/types/application';
import type { Resume } from '@/types/resume';
import { createCoreTaskSurfaceController } from '@/features/coreTaskSurface/controller';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  materialProps: vi.fn(),
  preparationProps: vi.fn(),
  analyzeJD: vi.fn(),
  events: [] as unknown[],
  materialKit: null as unknown,
  submissionPlan: null as unknown,
  fitHistory: [] as unknown[],
  jdCurrent: null as unknown,
  jdLoading: false,
  jdHistory: [] as unknown[],
  jdDetail: null as unknown,
}));

vi.mock('@/services/ai', () => ({ analyzeJD: state.analyzeJD }));
vi.mock('@/services/notes', () => ({
  listNotesByApp: vi.fn().mockResolvedValue([]),
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  updateNote: vi.fn(),
}));
vi.mock('@/services/events', () => ({ listEvents: vi.fn().mockResolvedValue([]) }));
vi.mock('@/services/applicationJdVersions', () => ({
  getCurrentApplicationJd: vi.fn(),
  getApplicationJdVersion: vi.fn(),
  listApplicationJdVersions: vi.fn(),
  saveApplicationJdVersion: vi.fn(),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: (options: { queryKey?: unknown[] }) => ({
    data: options.queryKey?.[0] === 'events'
      ? state.events
      : options.queryKey?.[0] === 'application-jd-current'
        ? state.jdCurrent
      : options.queryKey?.[0] === 'application-jd-history'
        ? state.jdHistory
        : options.queryKey?.[0] === 'application-jd-detail'
          ? state.jdDetail
          : options.queryKey?.[0] === 'submission-plan'
            ? state.submissionPlan
          : options.queryKey?.[0] === 'application-material-kit'
            ? state.materialKit
            : options.queryKey?.[0] === 'opportunity-fit-v2-reviews'
              ? state.fitHistory
            : [],
    isLoading: options.queryKey?.[0] === 'application-jd-current' && state.jdLoading,
  }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('./ApplicationDetail.module.css', () => ({ default: {} }));
vi.mock('./PilotAttachmentHandle', () => ({ createPilotAttachmentDragBinding: () => ({}) }));
vi.mock('./ScheduleEventForm', () => ({ default: () => null }));
vi.mock('./ReviewFormDrawer', () => ({ default: () => null }));
vi.mock('./MaterialKitDrawer', () => ({
  default: (props: {
    initialResumeID?: number;
    initialJdSnapshot?: string;
    initialJdVersionID?: number;
    pendingState?: string;
    resultUnknown?: boolean;
    sourceConflict?: boolean;
    onOwnerStateChange?: (state: { pending: boolean; resultUnknown: boolean; sourceConflict: boolean }) => void;
    onClose?: () => void;
  }) => {
    state.materialProps(props);
    return (
      <div data-testid="material-kit" data-resume-id={props.initialResumeID} data-jd={props.initialJdSnapshot} data-jd-version-id={props.initialJdVersionID} data-owner-pending={props.pendingState} data-owner-unknown={props.resultUnknown ? 'true' : 'false'} data-owner-conflict={props.sourceConflict ? 'true' : 'false'}>
        <button type="button" aria-label="close material kit" onClick={props.onClose}>close</button>
        <button type="button" aria-label="mark material pending" onClick={() => props.onOwnerStateChange?.({ pending: true, resultUnknown: false, sourceConflict: false })}>pending</button>
        <button type="button" aria-label="mark material unknown" onClick={() => props.onOwnerStateChange?.({ pending: false, resultUnknown: true, sourceConflict: false })}>unknown</button>
      </div>
    );
  },
}));
vi.mock('@/features/personalFit/PersonalFitEntry', () => ({
  default: ({ resumes, onInterview, onReview, requestOpen }: { resumes: Resume[]; onInterview?: (id: number) => void; onReview?: (id: number, scope?: string) => void; requestOpen?: boolean }) =>
    requestOpen ? <span data-testid="fit-open" /> : <>
      {onInterview && <button data-testid="fit-interview" onClick={() => onInterview(resumes[0].id)}>面试准备</button>}
      {onReview && <button data-testid="fit-ai" onClick={() => onReview(resumes[resumes.length - 1].id, 'workspace-a')}>AI review</button>}
    </>,
}));
vi.mock('./InterviewPreparationProposalDrawer', () => ({
  default: (props: { context: { applicationId: number; eventId: number; resumeId: number } }) => {
    state.preparationProps(props);
    return <div data-testid="interview-preparation" data-resume-id={props.context.resumeId} />;
  },
}));
vi.mock('./OpportunityFitReviewDrawer', () => ({
  default: (props: {
    suggestedResumeId?: number;
    onPrepareMaterials: (review: unknown, jdText: string, jdVersionId?: number) => void;
    onOwnerStateChange?: (state: { pending: boolean; resultUnknown: boolean; unsaved: boolean }) => void;
  }) => (
    <>
      <span data-testid="fit-ai-hint" data-resume-id={props.suggestedResumeId} />
      <button onClick={() => props.onPrepareMaterials({ source: { resume: { id: 11 } } }, 'Frozen JD text', 1)}>
        prepare
      </button>
      <button onClick={() => props.onOwnerStateChange?.({ pending: true, resultUnknown: false, unsaved: true })}>
        mark fit pending
      </button>
      <button onClick={() => props.onOwnerStateChange?.({ pending: false, resultUnknown: true, unsaved: true })}>
        mark fit unknown
      </button>
    </>
  ),
}));
vi.mock('@ant-design/icons', () => ({
  ArrowLeftOutlined: () => null,
  CalendarOutlined: () => null,
  RobotOutlined: () => null,
  PlusOutlined: () => null,
  AudioOutlined: () => null,
  DatabaseOutlined: () => null,
  FileTextOutlined: () => null,
  MoreOutlined: () => null,
  HistoryOutlined: () => null,
  EditOutlined: () => null,
}));
vi.mock('antd', () => {
  const Form = Object.assign(
    (props: { children: ReactNode; onFinish?: (value: unknown) => void }) => <form onSubmit={(event) => { event.preventDefault(); props.onFinish?.({}); }}>{props.children}</form>,
    {
      Item: (props: { children: ReactNode }) => <label>{props.children}</label>,
      useForm: () => [{ resetFields: vi.fn() }],
    },
  );
  const Input = Object.assign(
    (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
    { TextArea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...props} /> },
  );
  const Typography = {
    Title: (props: { children: ReactNode }) => <h2>{props.children}</h2>,
    Paragraph: (props: { children: ReactNode }) => <p>{props.children}</p>,
    Text: (props: { children: ReactNode }) => <span>{props.children}</span>,
  };
  return {
    Dropdown: (props: { children: ReactNode; menu?: { items?: Array<{ key: string; label: ReactNode; onClick?: () => void }> } }) => (
      <>{props.children}{props.menu?.items?.map((item) => <button key={item.key} onClick={item.onClick}>{item.label}</button>)}</>
    ),
    Button: ({ children, htmlType: _htmlType, loading: _loading, icon: _icon, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { htmlType?: string; loading?: boolean; icon?: ReactNode }) => (
      <button {...props}>{children}</button>
    ),
    Modal: (props: { open?: boolean; title?: ReactNode; children: ReactNode; footer?: ReactNode; onCancel?: () => void }) => (
      props.open ? <div role="dialog"><h3>{props.title}</h3>{props.children}</div> : null
    ),
    Divider: () => <hr />,
    Empty: (props: { description?: ReactNode }) => <div>{props.description}</div>,
    Form,
    Input,
    Popconfirm: (props: { children: ReactNode }) => <>{props.children}</>,
    Select: () => <select />,
    Space: (props: { children: ReactNode }) => <div>{props.children}</div>,
    Spin: () => <span>loading</span>,
    Tag: (props: { children: ReactNode }) => <span>{props.children}</span>,
    Timeline: () => null,
    Typography,
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  };
});

const {
  default: ApplicationDetail,
  projectApplicationInterviewChoices,
} = await import('./ApplicationDetail');

const application: Application = {
  id: 7,
  company_name: 'Example Co.',
  position_name: 'Backend Engineer',
  job_url: 'https://external.example/job/7',
  status: 'pending',
  source: 'manual',
  notes: '',
  applied_at: '2026-07-21T00:00:00Z',
  created_at: '2026-07-21T00:00:00Z',
  updated_at: '2026-07-21T00:00:00Z',
};

const resume: Resume = {
  id: 11,
  name: '主简历',
  file_path: '',
  parsed_data: '',
  parse_status: 'parsed',
  title: '主简历',
  is_master: true,
  parent_resume_id: null,
  source: 'manual',
  source_file_path: '',
  content_json: {},
  deleted_at: null,
  created_at: '2026-07-01T00:00:00Z',
  completion_percent: 100,
  missing_sections: [],
  is_complete: true,
};

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeEach(() => {
  state.materialProps.mockReset();
  state.preparationProps.mockReset();
  state.analyzeJD.mockReset();
  state.events = [];
  state.materialKit = null;
  state.submissionPlan = null;
  state.fitHistory = [];
  state.jdCurrent = null;
  state.jdLoading = false;
  state.jdHistory = [];
  state.jdDetail = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe('ApplicationDetail opportunity fit handoff', () => {
  it.each([41, 42])('checks the newly created job and JD after leaving another preparation tab (%i)', jdId => {
    const consume = vi.fn();
    act(() => root!.render(<ApplicationDetail application={{ ...application, id: 4 }} initialTab="preparation"
      resumes={[resume]} open onClose={vi.fn()} />));
    state.jdCurrent = { current: { id: 41, application_id: 7, jd_text: '岗位资料' } };
    act(() => root!.render(<ApplicationDetail application={application} open onClose={vi.fn()}
      entry={{ owner: application, step: 'fit', jdId }} consumeEntry={consume} resumes={[resume]} />));
    expect(consume).toHaveBeenCalled();
    expect(!!container?.querySelector('[data-testid="fit-open"]')).toBe(jdId === 41);
  });

  it('passes the selected graph resume only while the same confirmed JD is owned', () => {
    state.jdCurrent = { current: { id: 41, application_id: 7, jd_text: '岗位资料' } };
    const controller = createCoreTaskSurfaceController();
    const show = () => act(() => root?.render(<ApplicationDetail application={application}
      resumes={[resume, { ...resume, id: 23 }]} open onClose={vi.fn()} taskController={controller} />));
    show();
    const entry = container?.querySelector<HTMLButtonElement>('[data-testid="fit-ai"]');
    expect(entry).toBeTruthy();
    act(() => entry?.click());
    expect(controller.getState().active?.request.hints).toEqual({ suggestedResumeId: 23, suggestedJdVersionId: 41, suggestedWorkspaceScope: 'workspace-a' });
    expect(container?.querySelector('[data-testid="fit-ai-hint"]')?.getAttribute('data-resume-id')).toBe('23');
    state.jdCurrent = { current: { id: 42, application_id: 7, jd_text: '不同岗位资料' } };
    show();
    expect(container?.querySelector('[data-testid="fit-ai-hint"]')?.getAttribute('data-resume-id')).toBeNull();
  });

  it('projects application-only interview choices with stable lifecycle and identity guards', () => {
    const now = Date.parse('2026-07-24T09:00:00Z');
    const event = (id: number, overrides: Record<string, unknown> = {}) => ({
      id,
      application_id: 7,
      event_type: 'interview',
      subtype: `round-${id}`,
      scheduled_at: `2026-07-24T${id === 32 ? '11' : '10'}:00:00Z`,
      duration_minutes: 45,
      status: 'scheduled',
      ...overrides,
    });
    const rows = [
      event(32),
      event(31),
      event(33),
      event(33, { application_id: 8 }),
      event(34, { status: 'cancelled' }),
      event(35, { scheduled_at: '2026-07-26T10:00:00Z' }),
      event(36, { status: 'done', scheduled_at: '' }),
      event(37, { duration_minutes: 0 }),
    ] as never;

    const forward = projectApplicationInterviewChoices(rows, 7, now);
    const reverse = projectApplicationInterviewChoices([...rows].reverse() as never, 7, now);

    expect(forward.preparation.map((choice) => choice.eventId)).toEqual([31, 32]);
    expect(reverse.preparation.map((choice) => choice.eventId)).toEqual([31, 32]);
    expect(forward.review.map((choice) => choice.eventId)).toEqual([36]);
    expect(forward.preparation.some((choice) => [33, 34, 35, 37].includes(choice.eventId))).toBe(false);
  });

  it('opens a single executable interview beyond 24h with the chosen resume and leaves existing attempts alone', () => {
    state.jdCurrent = { current: { id: 41, application_id: 7, jd_text: '已确认岗位资料' } };
    const event = { id: 31, application_id: 7, event_type: 'interview', subtype: 'technical',
      scheduled_at: '2026-07-28T10:00:00Z', status: 'scheduled', duration_minutes: 45 };
    const launch = vi.fn().mockReturnValue({ kind: 'launched', generation: 1 });
    const show = (recovering = false) => {
      act(() => root?.render(
        <ApplicationDetail
          application={{ ...application, status: 'interview' }}
          resumes={[resume]}
          taskNow={Date.parse('2026-07-24T09:00:00Z')}
          onLaunchTask={launch}
          interviewPreparationAttempts={recovering ? { '7:31': { key: 'retry', result_unknown: true } } : {}}
          open onClose={vi.fn()}
        />,
      ));
      return container?.querySelector<HTMLButtonElement>('[data-testid="fit-interview"]');
    };
    state.events = [event, { ...event, id: 32, scheduled_at: '2026-07-24T12:00:00Z' }];
    expect(show()).toBeNull();
    state.events = [event];
    expect(show(true)).toBeNull();
    const prepare = show();
    expect(prepare).toBeTruthy();
    act(() => prepare?.click());
    expect(launch.mock.calls).toEqual([[{
      ref: { taskId: 'application.interview_prepare', applicationId: 7, eventId: 31 },
      source: 'application_task_card', focus: 'current', hints: { suggestedResumeId: 11 },
    }]]);
  });

  it('accepts only the generation-fenced resume selected by the readiness owner', () => {
    state.events = [{
      id: 31,
      application_id: 7,
      event_type: 'interview',
      subtype: '',
      tags: [],
      round: 1,
      scheduled_at: '2026-07-25T09:00:00Z',
      duration_minutes: 60,
      location: '',
      notes: '',
      status: 'todo',
      created_at: '2026-07-20T00:00:00Z',
    }];
    state.jdCurrent = { current: { id: 41, application_id: 7, jd_text: '已确认岗位资料' } };
    const controller = createCoreTaskSurfaceController();
    const result = controller.launch({
      ref: { taskId: 'application.interview_prepare', applicationId: 7, eventId: 31 },
      source: 'interview_event_card',
    });
    expect(result.kind).toBe('launched');
    const generation = result.kind === 'launched' ? result.generation : 0;

    act(() => root?.render(
      <ApplicationDetail
        application={{ ...application, status: 'interview' }}
        resumes={[resume]}
        taskController={controller}
        interviewPreparationSelection={{ generation, applicationId: 7, eventId: 31, resumeId: 11 }}
        open
        taskNow={Date.parse('2026-07-24T09:00:00Z')}
        onClose={vi.fn()}
      />,
    ));

    expect(container?.querySelector('[data-testid="interview-preparation"]')?.getAttribute('data-resume-id')).toBe('11');

    act(() => root?.render(
      <ApplicationDetail
        application={{ ...application, status: 'interview' }}
        resumes={[resume]}
        taskController={controller}
        interviewPreparationSelection={{ generation: generation + 1, applicationId: 7, eventId: 31, resumeId: 11 }}
        open
        taskNow={Date.parse('2026-07-24T09:00:00Z')}
        onClose={vi.fn()}
      />,
    ));
    expect(container?.textContent).toContain('请先在面试准备中心选择一份可用简历');
  });

  it('keeps the preparation header free of redundant source badges', () => {
    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));

    expect(container?.textContent).not.toContain('当前使用来源');
    expect(container?.textContent).toContain('投递材料');
    expect(state.analyzeJD).not.toHaveBeenCalled();
  });

  it('mounts the known JD as read-only context without turning the source URL into a link', () => {
    state.jdCurrent = {
      current: {
        id: 41,
        application_id: 7,
        version_number: 1,
        jd_text: '筱哲案例公司的后端岗位描述',
        source_url: 'https://example.invalid/jd/41',
        source_kind: 'ui',
        content_sha256: 'a'.repeat(64),
        utf8_byte_length: 30,
        preview: '筱哲案例公司的后端岗位描述',
        created_at: '2026-08-05T00:00:00Z',
      },
    };

    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));

    expect(container?.textContent).toContain('筱哲案例公司的后端岗位描述');
    expect(container?.textContent).toContain('https://example.invalid/jd/41');
    expect(container?.querySelector('a')).toBeNull();
    expect(state.analyzeJD).not.toHaveBeenCalled();
  });

  it('passes the current saved JD into Material Kit from the direct application action', () => {
    state.jdCurrent = {
      current: {
        id: 41,
        application_id: 7,
        version_number: 1,
        jd_text: '当前已确认的岗位资料',
        source_url: null,
        source_kind: 'ui',
        content_sha256: 'a'.repeat(64),
        utf8_byte_length: 30,
        preview: '当前已确认的岗位资料',
        created_at: '2026-08-05T00:00:00Z',
      },
    };

    const appliedApplication = { ...application, status: 'applied' } as typeof application;
    act(() => root?.render(
      <ApplicationDetail
        application={appliedApplication}
        resumes={[resume]}
        open
        taskNow={Date.parse('2026-07-24T09:00:00Z')}
        onClose={vi.fn()}
      />,
    ));
    act(() => {
      [...(container?.querySelectorAll('button') || [])]
        .find((button) => button.textContent === '查看投递材料')
        ?.click();
    });

    const materialKit = container?.querySelector('[data-testid="material-kit"]');
    expect(materialKit?.getAttribute('data-jd')).toBe('当前已确认的岗位资料');
    expect(materialKit?.getAttribute('data-jd-version-id')).toBe('41');
  });

  it.each([
    ['ready', false, '12'], ['stale', false, null], ['archived', false, null], ['ready', true, null],
  ] as const)('only suggests a reviewed version to a new material kit (%s, existing=%s)', (status, existing, expected) => {
    const current = { id: 41, application_id: 7, jd_text: '当前岗位资料', version_number: 2 };
    const chosen = { ...resume, id: 12, title: '投递版', content_json: { skills: ['Redis'] } };
    const source = { resume_id: 12, resume_title: chosen.title, jd_version_id: 41, jd_version_number: 2 };
    state.jdCurrent = { current };
    state.submissionPlan = {
      application_id: 7, company: application.company_name, position: application.position_name,
      selection: { ...source, id: 20, state: status },
      candidate: status === 'ready' ? { ...source, jd_text: current.jd_text, content: chosen.content_json, material: { state: 'none' } } : null,
    };
    if (existing) state.materialKit = { id: 2, application_id: 7, resume_id: 11, jd_version_id: 41, status: 'draft' };
    act(() => root?.render(<ApplicationDetail application={{ ...application, status: 'applied' }}
      resumes={[resume, chosen]} open onClose={vi.fn()} />));
    const button = [...(container?.querySelectorAll('button') || [])].find(item => item.textContent === '查看投递材料');
    act(() => button?.click());
    expect(container?.querySelector('[data-testid="material-kit"]')?.getAttribute('data-resume-id')).toBe(expected);
  });

  it('passes historical frozen Resume and JD into Material Kit without opening a URL', () => {
    state.jdCurrent = {
      current: {
        id: 41,
        application_id: 7,
        version_number: 1,
        jd_text: '当前岗位资料',
        source_url: null,
        source_kind: 'ui',
        content_sha256: 'a'.repeat(64),
        utf8_byte_length: 10,
        preview: '当前岗位资料',
        created_at: '2026-08-05T00:00:00Z',
      },
    };
    const pendingApplication = { ...application, status: 'pending' } as typeof application;
    act(() => root?.render(
      <ApplicationDetail
        application={pendingApplication}
        resumes={[resume]}
        open
        taskNow={Date.parse('2026-07-24T09:00:00Z')}
        onClose={vi.fn()}
      />,
    ));

    expect(container?.querySelector('a')).toBeNull();
    expect(state.analyzeJD).not.toHaveBeenCalled();

    act(() => {
      [...(container?.querySelectorAll('button') || [])]
        .find((button) => button.textContent === '开始判断')
        ?.click();
    });
    act(() => {
      [...(container?.querySelectorAll('button') || [])]
        .find((button) => button.textContent === 'prepare')
        ?.click();
    });

    const materialKit = container?.querySelector('[data-testid="material-kit"]');
    expect(materialKit?.getAttribute('data-resume-id')).toBe('11');
    expect(materialKit?.getAttribute('data-jd')).toBe('Frozen JD text');
  });

  it('consumes a matching AppShell handoff once and uses frozen values', async () => {
    writeMaterialKitHandoff({
      applicationId: 7,
      source: 'pilot',
      hints: { suggestedResumeId: 12, suggestedJdVersionId: 2 },
    });

    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));
    await act(async () => {
      await Promise.resolve();
    });

    expect(container?.querySelector('[data-testid="material-kit"]')?.getAttribute('data-resume-id')).toBe('12');
    expect(container?.querySelector('[data-testid="material-kit"]')?.getAttribute('data-jd')).toBeNull();
  });

  it('keeps a consumed handoff open when the current JD query transitions from loading to loaded', async () => {
    writeMaterialKitHandoff({
      applicationId: 7,
      source: 'pilot',
      hints: { suggestedResumeId: 12, suggestedJdVersionId: 2 },
    });
    state.jdCurrent = null;
    state.jdLoading = true;

    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));
    await act(async () => { await Promise.resolve(); });
    expect(container?.querySelector('[data-testid="material-kit"]')?.getAttribute('data-jd')).toBeNull();

    state.jdLoading = false;
    state.jdCurrent = {
      current: {
        id: 3,
        application_id: 7,
        version_number: 2,
        jd_text: 'New current JD',
        source_url: null,
        source_kind: 'ui',
        content_sha256: 'b'.repeat(64),
        utf8_byte_length: 16,
        preview: 'New current JD',
        created_at: '2026-08-06T00:00:00Z',
      },
    };
    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));
    expect(container?.querySelector('[data-testid="material-kit"]')?.getAttribute('data-jd')).toBeNull();
  });

  it('opens Material Kit for an application-only handoff and lets the owner resolve JD', async () => {
    writeMaterialKitHandoff({
      applicationId: 7,
      source: 'deep_link',
      hints: { suggestedResumeId: 12 },
    });

    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));
    await act(async () => { await Promise.resolve(); });

    expect(container?.querySelector('[data-testid="material-kit"]')).not.toBeNull();
  });

  it('clears consumed material prefill when switching to another Application', async () => {
    writeMaterialKitHandoff({
      applicationId: 7,
      source: 'pilot',
      hints: { suggestedResumeId: 12, suggestedJdVersionId: 2 },
    });
    const otherApplication = Object.assign({}, application, { id: 8 }) as typeof application;

    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));
    await act(async () => { await Promise.resolve(); });
    expect(container?.querySelector('[data-testid="material-kit"]')).not.toBeNull();

    act(() => root?.render(<ApplicationDetail application={otherApplication} open onClose={vi.fn()} />));
    await act(async () => { await Promise.resolve(); });
    expect(container?.querySelector('[data-testid="material-kit"]')).toBeNull();
  });

  it('clears the consumed material prefill immediately when Material Kit closes', async () => {
    writeMaterialKitHandoff({
      applicationId: 7,
      source: 'pilot',
      hints: { suggestedResumeId: 12, suggestedJdVersionId: 2 },
    });

    act(() => root?.render(<ApplicationDetail application={application} open onClose={vi.fn()} />));
    await act(async () => { await Promise.resolve(); });
    expect(container?.querySelector('[data-testid="material-kit"]')).not.toBeNull();

    act(() => {
      (container?.querySelector('[aria-label="close material kit"]') as HTMLButtonElement)?.click();
    });
    act(() => {
      (container?.querySelector('[data-core-task-owner]') as HTMLElement)?.dispatchEvent(new Event('animationend', { bubbles: true }));
    });

    expect(container?.querySelector('[data-testid="material-kit"]')).toBeNull();
    expect(state.materialProps.mock.calls.some(([props]) => (
      props.initialResumeID === 12 && props.initialJdSnapshot === undefined
    ))).toBe(true);
  });

  it('connects Material Kit owner state to the application-scoped surface guard', async () => {
    writeMaterialKitHandoff({
      applicationId: 7,
      source: 'deep_link',
      hints: { suggestedResumeId: 12 },
    });
    const guards: Array<{ pending: boolean; unsaved: boolean }> = [];
    act(() => root?.render(
      <ApplicationDetail
        application={application}
        open
        onClose={vi.fn()}
        onTaskSurfaceGuardChange={(guard) => guards.push(guard)}
      />,
    ));
    await act(async () => { await Promise.resolve(); });

    act(() => {
      (container?.querySelector('[aria-label="mark material pending"]') as HTMLButtonElement)?.click();
    });
    expect(guards[guards.length - 1]).toEqual({ pending: true, unsaved: true });
    expect(container?.querySelector('[data-testid="material-kit"]')?.getAttribute('data-owner-pending')).toBe('pending');

    act(() => {
      (container?.querySelector('[aria-label="mark material unknown"]') as HTMLButtonElement)?.click();
    });
    expect(guards[guards.length - 1]).toEqual({ pending: true, unsaved: true });
    expect(container?.querySelector('[data-testid="material-kit"]')?.getAttribute('data-owner-unknown')).toBe('true');
  });

  it('exposes the canonical Application-scoped evaluation task without URL analysis', () => {
    const openPilot = vi.fn();
    state.jdCurrent = {
      current: {
        id: 41,
        application_id: 7,
        version_number: 1,
        jd_text: '当前岗位资料',
        source_url: null,
        source_kind: 'ui',
        content_sha256: 'a'.repeat(64),
        utf8_byte_length: 10,
        preview: '当前岗位资料',
        created_at: '2026-08-05T00:00:00Z',
      },
    };
    act(() => root?.render(
      <ApplicationDetail
        application={application}
        resumes={[resume]}
        open
        onClose={vi.fn()}
        onOpenPilotOpportunityFit={openPilot}
      />,
    ));
    const button = [...(container?.querySelectorAll('button') || [])]
      .find((candidate) => candidate.textContent === '开始判断');
    act(() => button?.click());
    expect(container?.querySelector('[data-core-task-owner]')).not.toBeNull();
    expect(openPilot).not.toHaveBeenCalled();
    expect(state.analyzeJD).not.toHaveBeenCalled();
  });

  it('keeps the shared task surface guarded while the Fit owner is pending or unknown', () => {
    const guards: Array<{ pending: boolean; unsaved: boolean }> = [];
    state.jdCurrent = { current: { id: 41, application_id: 7, jd_text: '岗位资料', source_url: null } };
    act(() => root?.render(
      <ApplicationDetail
        application={application}
        resumes={[resume]}
        open
        onClose={vi.fn()}
        onTaskSurfaceGuardChange={(guard) => guards.push(guard)}
      />,
    ));
    act(() => {
      [...(container?.querySelectorAll('button') || [])]
        .find((button) => button.textContent === '开始判断')
        ?.click();
    });

    act(() => {
      [...(container?.querySelectorAll('button') || [])]
        .find((button) => button.textContent === 'mark fit pending')
        ?.click();
    });
    expect(guards[guards.length - 1]).toEqual({ pending: true, unsaved: true });

    act(() => {
      [...(container?.querySelectorAll('button') || [])]
        .find((button) => button.textContent === 'mark fit unknown')
        ?.click();
    });
    expect(guards[guards.length - 1]).toEqual({ pending: true, unsaved: true });
  });

  it('isolates standalone controller lifecycles across duplicate mounts of one application', () => {
    state.jdCurrent = { current: { id: 41, jd_text: '岗位资料', source_url: null } };
    act(() => root?.render(
      <>
        <ApplicationDetail application={application} resumes={[resume]} open onClose={vi.fn()} />
        <ApplicationDetail application={application} resumes={[resume]} open onClose={vi.fn()} />
      </>,
    ));
    const starts = [...(container?.querySelectorAll('button') ?? [])]
      .filter((button) => button.textContent === '开始判断');
    expect(starts).toHaveLength(2);
    act(() => starts[0]?.click());
    act(() => starts[1]?.click());
    expect(container?.querySelectorAll('[data-core-task-owner]')).toHaveLength(2);

    act(() => (container?.querySelectorAll('button[aria-label="关闭任务"]')[0] as HTMLButtonElement).click());
    act(() => (container?.querySelectorAll('[data-core-task-owner]')[0] as HTMLElement).dispatchEvent(new Event('animationend', { bubbles: true })));
    expect(container?.querySelectorAll('[data-core-task-owner]')).toHaveLength(1);
  });

  it('keeps standalone task identities separate for different applications', () => {
    state.jdCurrent = { current: { id: 41, jd_text: '岗位资料', source_url: null } };
    const otherApplication: Application = { ...application, id: 8, company_name: 'Other Co.' };
    act(() => root?.render(
      <>
        <ApplicationDetail application={application} resumes={[resume]} open onClose={vi.fn()} />
        <ApplicationDetail application={otherApplication} resumes={[resume]} open onClose={vi.fn()} />
      </>,
    ));
    const starts = [...(container?.querySelectorAll('button') ?? [])]
      .filter((button) => button.textContent === '开始判断');
    expect(starts).toHaveLength(2);
    act(() => starts[0]?.click());
    act(() => starts[1]?.click());
    expect([...(container?.querySelectorAll('[data-core-task-key]') ?? [])]
      .map((owner) => owner.getAttribute('data-core-task-key')))
      .toEqual(expect.arrayContaining([
        'application.opportunity_fit:applicationId=7',
        'application.opportunity_fit:applicationId=8',
      ]));
  });

  it('requires an explicit interview choice when Pilot targets multiple interviews', async () => {
    state.events = [
      { id: 31, application_id: 7, event_type: 'interview', subtype: 'technical', status: 'scheduled', duration_minutes: 45, scheduled_at: '2026-07-24T10:00:00Z' },
      { id: 32, application_id: 7, event_type: 'interview', subtype: 'behavioral', status: 'scheduled', duration_minutes: 45, scheduled_at: '2026-07-24T11:00:00Z' },
    ];
    act(() => root?.render(
      <ApplicationDetail
        application={application}
        open
        onClose={vi.fn()}
        taskNow={Date.parse('2026-07-24T09:00:00Z')}
        pilotInterviewPreparationApplicationId={7}
        onPilotInterviewPreparationFocusConsumed={vi.fn()}
      />,
    ));
    await act(async () => { await Promise.resolve(); });

    expect(container?.textContent).toContain('选择要准备的面试');
    expect(container?.textContent).toContain('technical');
    expect(container?.textContent).toContain('behavioral');
    const dialogButtons = [...(container?.querySelectorAll('[role="dialog"] button') || [])];
    expect(dialogButtons).toHaveLength(2);
    act(() => (dialogButtons[1] as HTMLButtonElement).click());
    expect(container?.textContent).toContain('面试准备建议');
  });
  it('opens the explicitly requested interview preparation event without showing a choice dialog', async () => {
    state.events = [
      { id: 31, application_id: 7, event_type: 'interview', subtype: 'technical', status: 'scheduled', duration_minutes: 45, scheduled_at: '2026-07-24T10:00:00Z' },
      { id: 32, application_id: 7, event_type: 'interview', subtype: 'behavioral', status: 'scheduled', duration_minutes: 45, scheduled_at: '2026-07-24T11:00:00Z' },
    ];
    act(() => root?.render(
      <ApplicationDetail
        application={application}
        open
        onClose={vi.fn()}
        pilotInterviewPreparationApplicationId={7}
        pilotInterviewPreparationEventId={32}
        taskNow={Date.parse('2026-07-24T09:00:00Z')}
        onPilotInterviewPreparationFocusConsumed={vi.fn()}
      />,
    ));
    await act(async () => { await Promise.resolve(); });

    expect(container?.querySelector('[role="dialog"]')).toBeNull();
    expect(container?.textContent).toContain('面试准备建议');
  });

  it('mounts next-step navigation with exact context and performs no write', () => {
    const onNavigate = vi.fn();
    const onSetDisposition = vi.fn();
    act(() => root?.render(
      <ApplicationDetail
        application={application}
        open
        onClose={vi.fn()}
        nextStepSuggestions={{
          candidates: [{
            id: 'prepare-event',
            stateKey: 'prepare-event-v1',
            title: 'Prepare event',
            reason: 'Use the selected interview context.',
            destination: { kind: 'interview_event', applicationId: 7, eventId: 32 },
            sources: [],
          }],
          sourceRisks: [],
        }}
        onSetDisposition={onSetDisposition}
        onNextStepNavigate={onNavigate}
      />,
    ));

    act(() => (container?.querySelector('article button') as HTMLButtonElement)?.click());

    expect(onNavigate).toHaveBeenCalledWith({ kind: 'interview_event', applicationId: 7, eventId: 32 });
    expect(onSetDisposition).not.toHaveBeenCalled();
    expect(state.analyzeJD).not.toHaveBeenCalled();
  });
});
