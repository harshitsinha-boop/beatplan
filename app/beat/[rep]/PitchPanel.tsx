'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CCard, CCardBody, CCardHeader, CCloseButton, COffcanvas, COffcanvasBody, COffcanvasHeader, COffcanvasTitle } from '@coreui/react';
import { AiDraftCard, type AiMetaInfo } from '@/components/AiDraftCard';
import { Explain } from '@/components/ExplainTooltip';
import { pitchText } from '@/lib/beat';
import type { Pitch } from '@/lib/tasks';

export interface PitchTarget { id: string; name: string }

interface PitchResponse {
  account: { id: string; name: string; nameAr: string; segment: string; tier: string; score: number; market: string; city: string };
  pitch: Pitch;
  meta: AiMetaInfo;
  basedOn: string[];
  issues: string[];
  arabicNote: string | null;
}

const friendly = (e: unknown) => ((e as Error).message === 'Failed to fetch' ? 'Could not reach the server. Try again.' : (e as Error).message);

/** Side panel with the pitch for one stop: English draft (editable, copyable) and, for GCC accounts, Arabic labelled machine-written. */
export function PitchPanel({ target, onClose }: { target: PitchTarget | null; onClose: () => void }) {
  const [data, setData] = useState<PitchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const current = useRef<string | null>(null);

  const load = useCallback(async (id: string, regenerate: boolean) => {
    current.current = id;
    setLoading(true);
    setError('');
    if (!regenerate) setData(null);
    try {
      const r = regenerate
        ? await fetch('/api/pitch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, regenerate: true }) })
        : await fetch(`/api/pitch?id=${encodeURIComponent(id)}`);
      const j = await r.json().catch(() => ({}));
      if (current.current !== id) return; // the panel moved on to another restaurant
      if (!r.ok) throw new Error(j.error ?? 'Could not load the pitch.');
      setData(j as PitchResponse);
    } catch (e) {
      if (current.current === id) setError(friendly(e));
    } finally {
      if (current.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (target) void load(target.id, false);
    else current.current = null;
  }, [target, load]);

  // Keyboard: focus moves into the panel when it opens, Escape closes it, and focus returns to the button that opened it.
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    if (!target) return;
    const opener = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => closeRef.current?.focus());
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [target]);

  const ar = data?.pitch.arabic;
  return (
    <COffcanvas placement="end" visible={!!target} onHide={onClose} aria-labelledby="pitch-title" style={{ width: 'min(560px, 100vw)' }}>
      <COffcanvasHeader className="border-bottom">
        <COffcanvasTitle id="pitch-title" className="h5 mb-0">Pitch coach{target ? `: ${target.name}` : ''}</COffcanvasTitle>
        <CCloseButton ref={closeRef} className="text-reset" onClick={onClose} aria-label="Close the pitch" />
      </COffcanvasHeader>
      <COffcanvasBody>
        {data && (
          <div className="small text-body-secondary mb-2">
            {data.account.segment} · {data.account.tier}-tier ({Math.round(data.account.score)}/100) · {data.account.city}
          </div>
        )}
        <AiDraftCard
          title="Pitch"
          body={data ? pitchText(data.pitch) : undefined}
          basedOn={data?.basedOn}
          meta={data?.meta}
          loading={loading}
          error={error}
          onRegenerate={target ? () => void load(target.id, true) : undefined}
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
        <p className="small text-body-secondary mt-3 mb-2">
          Uses only facts from the restaurant’s listing. Every draft is checked before it is shown: no invented numbers, no phone numbers,
          no stereotypes, no discount promises.
        </p>
        {target && <Link href={`/account/${target.id}`}>Open the full account card →</Link>}
      </COffcanvasBody>
    </COffcanvas>
  );
}
