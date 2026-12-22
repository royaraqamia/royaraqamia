'use client';

import {
  PROJECT_REQUEST_TYPE_LABELS,
  PROJECT_REQUEST_STATUS_LABELS,
} from '@/shared/contracts/project-requests-constants';
import { useCallback, useEffect, useMemo, useReducer } from 'react';
import dynamic from 'next/dynamic';
import { ClipboardList, Pencil, RefreshCw } from 'lucide-react';

import { Button } from '@/frontend/ui/primitives/button';
import { EmptyState } from '@/frontend/ui/primitives/empty-state';
import { Skeleton } from '@/frontend/ui/primitives/skeleton';
import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';
import { formatHijriDate } from '@/frontend/shared/format';
import { useAccountGate, useAccountScreen } from '@/frontend/state/use-account-list';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import {
  halveList,
  screenful,
  useSnapshot,
  useSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import { ApiError } from '@/frontend/transport/http';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { NeedsConnection } from '@/frontend/ui/shared/needs-connection';
import { getMyProjectRequests } from '@/frontend/api/project-requests';
import { getMyRetainers } from '@/frontend/api/retainers';
import { getMyTrainingApplications } from '@/frontend/api/training';
import { getMyConsultationBookings } from '@/frontend/api/consultation';
import type { ProjectRequest } from '@/shared/contracts/project-requests';
import { RETAINER_STATUS_LABELS } from '@/shared/contracts/retainers-constants';
import type { Retainer } from '@/shared/contracts/retainers';
import {
  TRAINING_APPLICATION_STATUS_LABELS,
  TRAINING_COURSE,
} from '@/shared/contracts/training-constants';
import type { TrainingApplication } from '@/shared/contracts/training';
import { CONSULTATION_BOOKING_STATUS_LABELS } from '@/shared/contracts/consultation-constants';
import type { ConsultationBooking } from '@/shared/contracts/consultation';
import { submissionsInitialState, submissionsReducer } from './my-submissions-view.reducer';

/**
 * The four edit forms load on the row's first edit: a member who only reads
 * their submissions should not pay for react-hook-form, the wizard steps and
 * the edit endpoints. Each form stays a separate chunk so opening one kind
 * never fetches the other three.
 */
const editFormLoading = () => <Skeleton className="h-32 w-full rounded-xl" />;

const ProjectRequestEditForm = dynamic(
  tolerateChunkFailure('project request edit form', () =>
    import('./project-request-edit-form').then((module) => ({
      default: module.ProjectRequestEditForm,
    }))
  ),
  { ssr: false, loading: editFormLoading }
);

const RetainerEditForm = dynamic(
  tolerateChunkFailure('retainer edit form', () =>
    import('./retainer-edit-form').then((module) => ({
      default: module.RetainerEditForm,
    }))
  ),
  { ssr: false, loading: editFormLoading }
);

const TrainingApplicationEditForm = dynamic(
  tolerateChunkFailure('training application edit form', () =>
    import('./training-application-edit-form').then((module) => ({
      default: module.TrainingApplicationEditForm,
    }))
  ),
  { ssr: false, loading: editFormLoading }
);

const ConsultationBookingEditForm = dynamic(
  tolerateChunkFailure('consultation booking edit form', () =>
    import('./consultation-booking-edit-form').then((module) => ({
      default: module.ConsultationBookingEditForm,
    }))
  ),
  { ssr: false, loading: editFormLoading }
);

type Kind = 'project_request' | 'retainer' | 'training_application' | 'consultation_booking';

interface Submission {
  id: string;
  kind: Kind;
  referenceCode: string;
  title: string;
  statusLabel: string;
  summary: string;
  createdAt: string;
  editedAt: string | null;
}

const KIND_LABELS: Record<Kind, string> = {
  project_request: 'طلب مشروع',
  retainer: 'تعاقُد شهري',
  training_application: 'التحاق بالتَّدريب',
  consultation_booking: 'حجز استشارة',
};

/** The surface's snapshot (#495): the four lists the view turned into rows. */
const ACCOUNT_SUBMISSIONS_ROUTE = '/account/submissions';

interface SubmissionsSnapshot {
  projectRequests: ProjectRequest[];
  retainers: Retainer[];
  applications: TrainingApplication[];
  bookings: ConsultationBooking[];
}

/** The byte budget's second pass over each list. */
function trimSubmissions(data: SubmissionsSnapshot): SubmissionsSnapshot | null {
  const next: SubmissionsSnapshot = {
    projectRequests: halveList(data.projectRequests),
    retainers: halveList(data.retainers),
    applications: halveList(data.applications),
    bookings: halveList(data.bookings),
  };

  const empty = Object.values(next).every((rows) => rows.length === 0);
  return empty ? null : next;
}

function toSubmissions(
  requests: ProjectRequest[],
  retainers: Retainer[],
  applications: TrainingApplication[],
  bookings: ConsultationBooking[]
): Submission[] {
  const fromRequests: Submission[] = requests.map((request) => ({
    id: request.id,
    kind: 'project_request',
    referenceCode: request.reference_code,
    title: PROJECT_REQUEST_TYPE_LABELS[request.project_type],
    statusLabel: PROJECT_REQUEST_STATUS_LABELS[request.status],
    summary: request.description,
    createdAt: request.created_at,
    editedAt: request.edited_at,
  }));

  const fromRetainers: Submission[] = retainers.map((retainer) => ({
    id: retainer.id,
    kind: 'retainer',
    referenceCode: retainer.reference_code,
    title: retainer.company ?? 'تعاقُد شهري',
    statusLabel: RETAINER_STATUS_LABELS[retainer.status],
    summary: retainer.needs,
    createdAt: retainer.created_at,
    editedAt: retainer.edited_at,
  }));

  const fromApplications: Submission[] = applications.map((application) => ({
    id: application.id,
    kind: 'training_application',
    referenceCode: application.reference_code,
    title: TRAINING_COURSE.title,
    statusLabel: TRAINING_APPLICATION_STATUS_LABELS[application.status],
    summary: application.goal ?? '',
    createdAt: application.created_at,
    editedAt: application.edited_at,
  }));

  const fromBookings: Submission[] = bookings.map((booking) => ({
    id: booking.id,
    kind: 'consultation_booking',
    referenceCode: booking.reference_code,
    title: booking.package_name ?? 'استشارة',
    statusLabel: CONSULTATION_BOOKING_STATUS_LABELS[booking.status],
    summary: booking.topic_description,
    createdAt: booking.created_at,
    editedAt: booking.edited_at,
  }));

  return [...fromRequests, ...fromRetainers, ...fromApplications, ...fromBookings].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

function SubmissionsSkeleton({ label }: { label: string }) {
  return (
    <div
      data-visual="submissions-loading"
      className="space-y-4"
      aria-busy="true"
      aria-label={label}
    >
      {[0, 1].map((key) => (
        <div key={key} className="rounded-2xl border border-border/60 bg-card p-5">
          <Skeleton className="mb-3 h-5 w-48" />
          <Skeleton className="mb-2 h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
}

/**
 * The signed-in visitor's own submissions across the intake flows. Only rows
 * submitted while signed in appear here — an anonymous submission has no
 * account to prove ownership against, so it cannot be edited.
 *
 * The guard moved client-side (#448): the page is a data-free shell the worker
 * may cache, and this view reads the session itself — network failure is never
 * a logout, so a cached shell stays signed in — and reads the four lists
 * through the never-cache `/api` prefixes. A guest is pointed at sign-in in
 * place, and a read that never reached the server renders the shared
 * needs-connection state instead of the forever-skeleton an uncaught rejection
 * used to leave behind.
 *
 * The edit forms and the save handlers stay per-kind, so a project request and
 * a retainer never share a mutable shape; only the list chrome is common.
 */
export function MySubmissionsView() {
  const gate = useAccountGate();
  const { identity } = useLocalIdentity();
  const [state, dispatch] = useReducer(submissionsReducer, undefined, submissionsInitialState);
  const {
    projectRequests,
    retainers,
    applications,
    bookings,
    editingKey,
    loadFailed,
    loadOffline,
  } = state;

  // The last screen this identity's submissions painted (#495): the lists are
  // network reads, so the snapshot is what stops the first frame being a
  // skeleton for a visitor who just looked at them.
  const snapshot = useSnapshot<SubmissionsSnapshot>(identity, ACCOUNT_SUBMISSIONS_ROUTE);
  const loaded = useMemo(() => {
    if (!projectRequests || !retainers || !applications || !bookings) return null;
    return {
      projectRequests: screenful(projectRequests),
      retainers: screenful(retainers),
      applications: screenful(applications),
      bookings: screenful(bookings),
    };
  }, [projectRequests, retainers, applications, bookings]);
  useSnapshotRecorder(identity, ACCOUNT_SUBMISSIONS_ROUTE, loaded, {
    trim: trimSubmissions,
  });

  // What the lists paint with: the response once it lands, the last screen before.
  const requests = projectRequests ?? snapshot?.projectRequests ?? null;
  const retainerRows = retainers ?? snapshot?.retainers ?? null;
  const applicationRows = applications ?? snapshot?.applications ?? null;
  const bookingRows = bookings ?? snapshot?.bookings ?? null;

  const painted =
    requests !== null && retainerRows !== null && applicationRows !== null && bookingRows !== null
      ? {
          requests,
          retainers: retainerRows,
          applications: applicationRows,
          bookings: bookingRows,
        }
      : null;
  const submissions =
    painted !== null
      ? toSubmissions(painted.requests, painted.retainers, painted.applications, painted.bookings)
      : null;
  const list = useAccountScreen<Submission>({
    data: submissions,
    answered: loaded !== null,
    failed: loadFailed && snapshot === null,
  });

  const load = useCallback(async () => {
    dispatch({ type: 'loadStarted' });
    try {
      const [requests, rows, training, consultations] = await Promise.all([
        getMyProjectRequests(),
        getMyRetainers(),
        getMyTrainingApplications(),
        getMyConsultationBookings(),
      ]);
      dispatch({
        type: 'loaded',
        projectRequests: requests,
        retainers: rows,
        applications: training,
        bookings: consultations,
      });
    } catch (error) {
      dispatch({
        type: 'loadFailed',
        offline: error instanceof ApiError && error.isNetworkError,
      });
    }
  }, []);

  useEffect(() => {
    if (gate !== 'member') return;
    void load();
  }, [gate, load]);

  if (list.screen === 'loading') return <SubmissionsSkeleton label="جاري تحميل طلباتك" />;

  if (list.screen === 'guest') {
    return (
      <SignInCta href="/auth/login?redirect=/account/submissions" visual="submissions-guest" />
    );
  }

  // A failed load with a snapshot on screen keeps the last rows: the error state
  // is for "nothing to show", not for "the newest read failed" (#495).
  if (list.screen === 'failed') {
    if (loadOffline) {
      return (
        <NeedsConnection
          message="تعذّر تحميل طلباتك: لم يصل الطَّلب إلى الخادم. تحقَّق من اتِّصالك ثم أعد المحاولة."
          onRetry={() => void load()}
        />
      );
    }

    return (
      <div
        data-visual="submissions-error"
        className="space-y-4 rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-center"
      >
        <p className="text-sm font-bold text-destructive sm:text-base">تعذّر تحميل طلباتك.</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mx-auto inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          <span>إعادة المحاولة</span>
        </button>
      </div>
    );
  }

  if (list.screen === 'empty') {
    return (
      <EmptyState
        visual="submissions-empty"
        icon={ClipboardList}
        title="لا توجد طلبات بعد"
        description="عندما ترسل طلبًا وأنت مسجَّل الدُّخول، سيظهر هنا ويمكنك تعديله في أيِّ وقت."
      />
    );
  }

  if (!painted) return <SubmissionsSkeleton label="جاري تحميل طلباتك" />;

  return (
    <ul data-visual="submissions-list" className="space-y-4">
      {list.rows.map((submission) => {
        const key = `${submission.kind}:${submission.id}`;
        const isEditing = editingKey === key;

        return (
          <li
            key={key}
            className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold text-primary">
                    {KIND_LABELS[submission.kind]}
                  </span>
                  <h2 className="text-base font-bold text-foreground">{submission.title}</h2>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <code
                    dir="ltr"
                    className="block font-mono text-xs tracking-tight text-muted-foreground"
                  >
                    {submission.referenceCode}
                  </code>
                  <span className="rounded-full border border-border/60 bg-muted/50 px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground">
                    {submission.statusLabel}
                  </span>
                </div>
              </div>

              {!isEditing && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => dispatch({ type: 'editStarted', key })}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                  تعديل
                </Button>
              )}
            </div>

            <p className="mt-3 text-sm leading-relaxed text-foreground/90">{submission.summary}</p>

            <p className="mt-3 text-xs text-muted-foreground">
              {submission.editedAt
                ? `آخر تعديل: ${formatHijriDate(submission.editedAt)}`
                : `أُرسل في: ${formatHijriDate(submission.createdAt)}`}
            </p>

            {isEditing && (
              <div className="mt-5 border-t border-border/50 pt-5">
                {submission.kind === 'project_request' && (
                  <ProjectRequestEditForm
                    request={painted.requests.find((row) => row.id === submission.id)!}
                    onSaved={(updated) => {
                      dispatch({ type: 'projectRequestSaved', request: updated });
                    }}
                    onCancel={() => dispatch({ type: 'editStopped' })}
                  />
                )}
                {submission.kind === 'retainer' && (
                  <RetainerEditForm
                    retainer={painted.retainers.find((row) => row.id === submission.id)!}
                    onSaved={(updated) => {
                      dispatch({ type: 'retainerSaved', retainer: updated });
                    }}
                    onCancel={() => dispatch({ type: 'editStopped' })}
                  />
                )}
                {submission.kind === 'training_application' && (
                  <TrainingApplicationEditForm
                    application={painted.applications.find((row) => row.id === submission.id)!}
                    onSaved={(updated) => {
                      dispatch({ type: 'applicationSaved', application: updated });
                    }}
                    onCancel={() => dispatch({ type: 'editStopped' })}
                  />
                )}
                {submission.kind === 'consultation_booking' && (
                  <ConsultationBookingEditForm
                    booking={painted.bookings.find((row) => row.id === submission.id)!}
                    onSaved={(updated) => {
                      dispatch({ type: 'bookingSaved', booking: updated });
                    }}
                    onCancel={() => dispatch({ type: 'editStopped' })}
                  />
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
