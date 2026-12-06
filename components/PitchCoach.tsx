'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CCard, CCardBody, CCardHeader } from '@coreui/react';
import { AiDraftCard, type AiMetaInfo } from './AiDraftCard';
import { Explain } from './ExplainTooltip';
import { pitchText } from '@/lib/beat';
import type { Pitch } from '@/lib/tasks';

export interface PitchResponse {
  account: { id: string; name: string; nameAr: string; segment: string; tier: string; score: number; market: string; city: string };
  pitch: Pitch;
  meta: AiMetaInfo;
  basedOn: string[];
  issues: string[];
  arabicNote: string | null;
}

export interface PitchState {
  data: PitchResponse | null;
  loading: boolean;
  error: string;
  regenerate: () => void;
}

const friendly = (e: unknown) => ((e as Error).message === 'Failed to fetch' ? 'Could not reach the server. Try again.' : (e as Error).message);

/** Loads the pitch for one restaurant from /api/pitch; a stale answer for a previous restaurant is dropped. */
export function usePitch(id: string | null): PitchState {
  const [data, setData] = useState<PitchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const current = useRef<string | null>(null);

  const load = useCallback(async (pid: string, regenerate: boolean) => {
    current.current = pid;
    setLoading(true);
    setError('');
    if (!regenerate) setData(null);
    try {
      const r = regenerate
        ? await fetch('/api/pitch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: pid, regenerate: true }) })
        : await fetch(`/api/pitch?id=${encodeURIComponent(pid)}`);
      const j = await r.json().catch(() => ({}));
      if (current.current !== pid) return;
      if (!r.ok) throw new Error(j.error ?? 'Could not load the pitch.');
      setData(j as PitchResponse);
    } catch (e) {
      if (current.current === pid) setError(friendly(e));
    } finally {
      if (current.current === pid) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (id) void load(id, false);
    else current.current = null;
  }, [id, load]);

  return { data, loading, error, regenerate: () => { if (id) void load(id, true); } };
}

/** The pitch: English draft (editable, copyable, honestly labelled) and, for GCC restaurants, Arabic labelled machine-written. */
export function PitchBody({ state, title = 'Pitch' }: { state: PitchState; title?: string }) {
  const { data, loading, error } = state;
  const ar = data?.pitch.arabic;
  return (
    <>
      <AiDraftCard
        title={title}
        body={data ? pitchText(data.pitch) : undefined}
        basedOn={data?.basedOn}
        meta={data?.meta}
        loading={loading}
        error={error}
        onRegenerate={state.regenerate}
        emptyHint="Loading the pitch…"
      />
      {ar && !loading && (
        <CCard className="mt-3">
          <CCardHeader className="d-flex gap-2 align-items-center flex-wrap">
            <strong>Arabic</strong>
            <span className="badge text-bg-warning"><Explain term="machine-written">Machine-written</Explain></span>
            {data?.account.nameAr && <span className="ar ms-auto" lang="ar" dir="rtl">{data.account.nameAr}</span>}
          </CCardHeader>
          <CCardBody>
            <div className="ar" lang="ar" dir="rtl">
              <p className="mb-2">{ar.opener}</p>
              <ol className="mb-2">{ar.questions.map((q, i) => <li key={i}>{q}</li>)}</ol>
              <p className="mb-1 fw-semibold">{ar.objection}</p>
              <p className="mb-0">{ar.answer}</p>
            </div>
            {data?.arabicNote && <div className="small text-body-secondary mt-2">{data.arabicNote}</div>}
          </CCardBody>
        </CCard>
      )}
      <p className="small text-body-secondary mt-3 mb-0">
        Uses only facts from the restaurant’s listing. Every draft is checked before it is shown: no invented numbers, no phone numbers,
        no stereotypes, no discount promises.
      </p>
    </>
  );
}
